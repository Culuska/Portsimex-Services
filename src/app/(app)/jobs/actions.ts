"use server";

import { dgPending } from "@/lib/shipment-direction";
import { lineMinistries } from "@/lib/exemption-offices";
import { z } from "zod";
import { revalidatePath } from "next/cache";
import type { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { requireJobAccess } from "@/lib/session";
import { assignmentError } from "@/lib/job-assign";
import { hasPermission } from "@/lib/permission-catalog";
import { audit } from "@/lib/audit";
import { uploadJobFile } from "@/lib/blob";
import { nextInvoiceNumber } from "@/lib/numbering";
import { detailsOf, financialsOf, jobFinanceSelect, syncServiceRequestStatus } from "@/lib/jobs";
import { isExpenseBilled, type InvoiceStatus } from "@/lib/job-finance";
import {
  archiveBlockers,
  assertJobTransition,
  checkCompleteStage,
  closureBlockers,
  completionBlockers,
  currentStage,
  isJobActive,
  JobRuleError,
} from "@/lib/job-rules";
import { parseFields } from "@/lib/service-templates";
import { appendNote, exemptionEvidenceBlocker, exemptionProcedure, isExemptionService, jobExemptionRoute, linkedExemptionNumber, parseRoute, routeLabel, canHaveLinkedExemption } from "@/lib/exemption-procedure";
import { createJob } from "@/lib/jobs";
import { applyFreightRoute, replaceWorkflow } from "@/lib/workflow";
import { canInvoice, canReopen, FINANCE_STATUS_LABEL, type FinanceStatus } from "@/lib/handover-rules";
import { notify, unbilledServiceCharges, usersWithPermission } from "@/lib/handover";
import { CLEAR_INVOICE_APPROVAL } from "@/lib/invoice-approval";
import { redirect } from "next/navigation";
import { advanceBalance } from "@/lib/finance-rules";
import { freightKindOf, freightProcedure, isFreightMode, jobFields, jobFreightMode, procedureLabel } from "@/lib/freight-procedures";
import { dateValue, fillEmptyDetails } from "@/lib/case-details";
import { STAGE_EVENTS, stagesToAutoComplete } from "@/lib/case-status";

type State = { error: string | null };
const ok: State = { error: null };

function refresh(jobId: string) {
  revalidatePath(`/jobs/${jobId}`);
  revalidatePath("/jobs");
}

async function loadJob(jobId: string) {
  return prisma.job.findUniqueOrThrow({
    where: { id: jobId },
    include: { stages: true, documents: true, service: true },
  });
}

// ---------------------------------------------------------------------------
// Job status
// ---------------------------------------------------------------------------

type Move = "START" | "WAIT" | "RESUME" | "COMPLETE" | "CLOSE" | "REOPEN";
const MOVE_TARGET = {
  START: "IN_PROGRESS",
  WAIT: "WAITING",
  RESUME: "IN_PROGRESS",
  COMPLETE: "COMPLETED",
  CLOSE: "CLOSED",
  REOPEN: "IN_PROGRESS",
} as const;
// Closing is Finance's step (after the job is accepted, billed and paid);
// reopening a completed job is a manager's.
const MANAGER_MOVES: Move[] = ["REOPEN"];

export async function moveJobAction(jobId: string, move: Move): Promise<State> {
  const user = await requireJobAccess(jobId, move === "CLOSE" ? "invoices.manage" : "jobs.manage");
  if (MANAGER_MOVES.includes(move) && !hasPermission(user.grant, "jobs.supervise")) return { error: "Only a manager can do that." };
  const job = await prisma.job.findUniqueOrThrow({
    where: { id: jobId },
    include: { stages: true, documents: true, service: true, ...jobFinanceSelect },
  });
  const to = MOVE_TARGET[move];
  try {
    assertJobTransition(job.status, to);
  } catch (e) {
    return { error: e instanceof JobRuleError ? e.message : "Not allowed." };
  }

  if (move === "COMPLETE") {
    const blockers = completionBlockers({
      status: job.status,
      stages: job.stages,
      docs: job.documents,
      reconcile: job.service.reconcileQuantities,
      details: detailsOf(job.details),
    });
    if (blockers.length > 0) return { error: `Can't complete yet: ${blockers.join(" ")}` };
  }
  const financeStatus = job.financeStatus as FinanceStatus;
  if (move === "REOPEN" && !canReopen(financeStatus)) {
    return { error: `Finance holds this job (${FINANCE_STATUS_LABEL[financeStatus].toLowerCase()}). Ask Finance to return it before reopening.` };
  }
  if (move === "CLOSE") {
    if (financeStatus !== "ACCEPTED") return { error: "Finance must accept the job's charges before it can be closed." };
    const f = financialsOf(job);
    const blockers = closureBlockers({
      status: job.status,
      unbilledBillableCosts: f.unbilledBillableCosts,
      invoicedTotal: f.invoiced,
      outstanding: f.outstanding,
      draftInvoiceLines: f.draftLines,
    });
    if (blockers.length > 0) return { error: `Can't close yet: ${blockers.join(" ")}` };
  }

  const now = new Date();
  await prisma.$transaction(async (tx) => {
    await tx.job.update({
      where: { id: jobId },
      data: {
        status: to,
        completedAt: move === "COMPLETE" ? now : move === "REOPEN" ? null : undefined,
        closedAt: move === "CLOSE" ? now : undefined,
        ...(move === "CLOSE" ? { financeStatus: "FINANCIALLY_CLOSED" as const } : {}),
      },
    });
    // The checklist tasks are part of the work: completing the job closes the
    // ones still open, so they don't linger on the officer's list.
    const closedTasks =
      move === "COMPLETE" ? (await tx.jobTask.updateMany({ where: { jobId, status: { in: ["TODO", "IN_PROGRESS"] } }, data: { status: "DONE", completedAt: now } })).count : 0;
    await audit(tx, user, {
      action: `JOB_${move}`,
      module: "Jobs",
      entityType: "Job",
      entityId: jobId,
      reference: job.jobNumber,
      jobId,
      message: `${job.jobNumber} moved from ${job.status} to ${to}.${closedTasks ? ` ${closedTasks} open checklist task${closedTasks === 1 ? "" : "s"} closed with the job.` : ""}`,
    });
    await syncServiceRequestStatus(tx, job.serviceRequestId);
    if (move === "COMPLETE") {
      const managers = (await usersWithPermission("jobs.supervise", tx)).filter((id) => id !== user.id);
      await notify(tx, managers, jobId, `${user.name ?? "An officer"} completed ${job.jobNumber} -- review it and send it to Finance.`);
    }
    if (move === "CLOSE" && job.responsibleId && job.responsibleId !== user.id) {
      await notify(tx, [job.responsibleId], jobId, `${job.jobNumber} is paid and closed -- nothing more to do on it.`);
    }
  });
  refresh(jobId);
  return ok;
}

const cancelSchema = z.object({ reason: z.string().trim().min(3, "Give a reason for cancelling") });

export async function cancelJobAction(jobId: string, _prev: State, formData: FormData): Promise<State> {
  const user = await requireJobAccess(jobId, "jobs.supervise");
  const parsed = cancelSchema.safeParse({ reason: formData.get("reason") ?? "" });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Invalid input" };
  const job = await prisma.job.findUniqueOrThrow({ where: { id: jobId }, include: jobFinanceSelect });
  try {
    assertJobTransition(job.status, "CANCELLED");
  } catch (e) {
    return { error: e instanceof JobRuleError ? e.message : "Not allowed." };
  }
  if (financialsOf(job).invoiced > 0) return { error: "This job has already been invoiced -- it can't be cancelled." };

  await prisma.$transaction(async (tx) => {
    await tx.job.update({ where: { id: jobId }, data: { status: "CANCELLED", cancelledAt: new Date(), cancelReason: parsed.data.reason } });
    await tx.jobTask.updateMany({ where: { jobId, status: { in: ["TODO", "IN_PROGRESS"] } }, data: { status: "CANCELLED" } });
    await audit(tx, user, {
      action: "JOB_CANCELLED",
      module: "Jobs",
      entityType: "Job",
      entityId: jobId,
      reference: job.jobNumber,
      jobId,
      message: `${job.jobNumber} cancelled: ${parsed.data.reason}`,
    });
    await syncServiceRequestStatus(tx, job.serviceRequestId);
  });
  refresh(jobId);
  return ok;
}

export async function setJobArchivedAction(jobId: string, archive: boolean): Promise<State> {
  const user = await requireJobAccess(jobId, "jobs.supervise");
  const job = await prisma.job.findUniqueOrThrow({
    where: { id: jobId },
    select: {
      jobNumber: true,
      status: true,
      financeStatus: true,
      archivedAt: true,
      ...jobFinanceSelect,
      advances: { select: { amount: true, applications: { select: { amount: true } }, refunds: { select: { amount: true } } } },
    },
  });
  if (!!job.archivedAt === archive) return ok;
  if (archive) {
    const [openMoneyRequests, unpaidCosts] = await Promise.all([
      prisma.expenseRequest.count({ where: { jobId, status: { notIn: ["REJECTED", "CANCELLED", "CLOSED"] } } }),
      // Lines on a supplier bill are paid through the bill; their own status doesn't change.
      prisma.expense.count({
        where: {
          jobId,
          OR: [
            { status: "PENDING_APPROVAL" },
            { supplierBillId: null, status: { in: ["PENDING", "APPROVED"] } },
            { status: { not: "REJECTED" }, supplierBill: { status: { in: ["OPEN", "PARTIALLY_PAID"] } } },
          ],
        },
      }),
    ]);
    const money = financialsOf(job);
    const unusedAdvances = job.advances.filter(
      (a) => advanceBalance(Number(a.amount), a.applications.map((p) => Number(p.amount)), a.refunds.map((r) => Number(r.amount))).remaining > 0.005,
    ).length;
    const blockers = archiveBlockers({
      status: job.status,
      financiallyClosed: job.financeStatus === "FINANCIALLY_CLOSED",
      openMoneyRequests,
      unpaidCosts,
      unbilledBillableCosts: money.unbilledBillableCosts,
      draftInvoiceLines: money.draftLines,
      outstanding: money.outstanding,
      unusedAdvances,
    });
    if (blockers.length > 0) return { error: `Can't archive yet: ${blockers.join(" ")}` };
  }
  await prisma.$transaction(async (tx) => {
    await tx.job.update({ where: { id: jobId }, data: { archivedAt: archive ? new Date() : null } });
    await audit(tx, user, {
      action: archive ? "JOB_ARCHIVED" : "JOB_UNARCHIVED",
      module: "Jobs",
      entityType: "Job",
      entityId: jobId,
      reference: job.jobNumber,
      jobId,
      message: `${job.jobNumber} ${archive ? "archived" : "restored from the archive"}.`,
    });
  });
  refresh(jobId);
  return ok;
}

// ---------------------------------------------------------------------------
// Workflow stages
// ---------------------------------------------------------------------------

export async function completeStageAction(jobId: string, stageId: string, _prev: State, formData: FormData): Promise<State> {
  const user = await requireJobAccess(jobId, "jobs.manage");
  const job = await loadJob(jobId);
  const stage = job.stages.find((s) => s.id === stageId);
  if (!stage) return { error: "Stage not found." };
  // Dangerous goods: a manager reviews the handling before any work step is done.
  if (dgPending(detailsOf(job.details))) return { error: "This shipment has dangerous goods -- a manager has to review them (box at the top of the job) before work starts." };
  const blocker = checkCompleteStage(stage, job.stages, job.documents, job.status) ?? (isExemptionService(job.service.code) ? exemptionEvidenceBlocker(stage.name, job.documents, detailsOf(job.details)) : null);
  if (blocker) return { error: blocker };
  const note = String(formData.get("note") ?? "").trim() || null;
  await advanceStage(job, stage, "DONE", user, note);
  refresh(jobId);
  return ok;
}

export async function skipStageAction(jobId: string, stageId: string): Promise<State> {
  const user = await requireJobAccess(jobId, "jobs.supervise");
  const job = await loadJob(jobId);
  const stage = job.stages.find((s) => s.id === stageId);
  if (!stage) return { error: "Stage not found." };
  if (!isJobActive(job.status)) return { error: "Reopen the job first." };
  if (currentStage(job.stages)?.id !== stage.id) return { error: "Only the current stage can be skipped." };
  await advanceStage(job, stage, "SKIPPED", user, "Skipped by manager");
  refresh(jobId);
  return ok;
}

async function advanceStage(
  job: Awaited<ReturnType<typeof loadJob>>,
  stage: { id: string; position: number; name: string },
  outcome: "DONE" | "SKIPPED",
  user: { id: string; name?: string | null },
  note: string | null,
) {
  const now = new Date();
  const next = [...job.stages].sort((a, b) => a.position - b.position).find((s) => s.position > stage.position && s.status === "PENDING");
  const previousNote = job.stages.find((s) => s.id === stage.id)?.note ?? null;
  await prisma.$transaction(async (tx) => {
    await tx.jobStage.update({
      where: { id: stage.id },
      data: { status: outcome, completedAt: now, completedById: user.id, note: note ? appendNote(previousNote, note, now, user.name) : previousNote },
    });
    if (next) await tx.jobStage.update({ where: { id: next.id }, data: { status: "IN_PROGRESS", startedAt: now } });
    if (job.status === "OPEN") await tx.job.update({ where: { id: job.id }, data: { status: "IN_PROGRESS" } });
    await audit(tx, user, {
      action: outcome === "DONE" ? "JOB_STAGE_COMPLETED" : "JOB_STAGE_SKIPPED",
      module: "Jobs",
      entityType: "Job",
      entityId: job.id,
      reference: job.jobNumber,
      jobId: job.id,
      message: `${job.jobNumber}: stage "${stage.name}" ${outcome === "DONE" ? "completed" : "skipped"}${note && outcome === "DONE" ? ` -- ${note}` : ""}.`,
    });
    if (job.status === "OPEN") await syncServiceRequestStatus(tx, job.serviceRequestId);
  });
}

// ---------------------------------------------------------------------------
// Document checklist
// ---------------------------------------------------------------------------

export async function receiveDocumentAction(jobId: string, docId: string, _prev: State, formData: FormData): Promise<State> {
  const user = await requireJobAccess(jobId, "jobs.manage");
  const job = await loadJob(jobId);
  const doc = job.documents.find((d) => d.id === docId);
  if (!doc) return { error: "Document not found." };
  if (!isJobActive(job.status) && job.status !== "COMPLETED") return { error: `The job is ${job.status.toLowerCase()}.` };

  let upload: { url: string; fileName: string } | null = null;
  const file = formData.get("file");
  if (file instanceof File && file.size > 0) {
    if (file.size > 4 * 1024 * 1024) return { error: "Files must be 4 MB or smaller -- scan at a lower resolution or split the document." };
    try {
      upload = await uploadJobFile(file, jobId);
    } catch {
      return { error: "The file couldn't be uploaded (file storage isn't configured). Record it as received without a file, or try again later." };
    }
  }
  const reference = String(formData.get("reference") ?? "").trim() || null;
  const expiry = String(formData.get("expiryDate") ?? "");
  if (expiry && Number.isNaN(new Date(expiry).getTime())) return { error: "Enter a valid expiry date." };
  // The official output's number and expiry flow into the case fields
  // (certificate no., issued document expiry) when those are still empty.
  const details = doc.isOutput
    ? fillEmptyDetails(detailsOf(job.details), job.service.fields, {
        certificateNumber: reference,
        referenceNumber: reference,
        expiryDate: expiry ? dateValue(new Date(expiry)) : null,
        documentExpiry: expiry ? dateValue(new Date(expiry)) : null,
      })
    : null;

  await prisma.$transaction(async (tx) => {
    await tx.jobDocument.update({
      where: { id: docId },
      data: {
        received: true,
        receivedAt: new Date(),
        receivedById: user.id,
        reference: reference ?? doc.reference,
        expiryDate: expiry ? new Date(expiry) : doc.expiryDate,
        fileUrl: upload?.url ?? doc.fileUrl,
        fileName: upload?.fileName ?? doc.fileName,
        waived: false,
        waivedReason: null,
      },
    });
    if (details) await tx.job.update({ where: { id: jobId }, data: { details: details as Prisma.InputJsonValue } });
    if (doc.isOutput && isJobActive(job.status)) {
      // Receiving the official output completes the collection stage.
      const stages = await tx.jobStage.findMany({ where: { jobId } });
      const done = stagesToAutoComplete(stages, STAGE_EVENTS.OUTPUT_RECEIVED);
      if (done.length > 0) {
        const now = new Date();
        for (const s of done) await tx.jobStage.update({ where: { id: s.id }, data: { status: "DONE", completedAt: now, completedById: user.id, note: appendNote(s.note, `${doc.name} received`, now, user.name) } });
        const last = done[done.length - 1].position;
        const next = stages.filter((s) => s.position > last && s.status === "PENDING").sort((a, b) => a.position - b.position)[0];
        if (next) await tx.jobStage.update({ where: { id: next.id }, data: { status: "IN_PROGRESS", startedAt: now } });
      }
    }
    await audit(tx, user, {
      action: "JOB_DOCUMENT_RECEIVED",
      module: "Jobs",
      entityType: "Job",
      entityId: jobId,
      reference: job.jobNumber,
      jobId,
      message: `${job.jobNumber}: "${doc.name}" received${upload ? ` (file ${upload.fileName})` : ""}${reference ? `, ref ${reference}` : ""}.`,
    });
  });
  refresh(jobId);
  return ok;
}

export async function unreceiveDocumentAction(jobId: string, docId: string): Promise<State> {
  const user = await requireJobAccess(jobId, "jobs.manage");
  const job = await loadJob(jobId);
  const doc = job.documents.find((d) => d.id === docId);
  if (!doc) return { error: "Document not found." };
  if (!isJobActive(job.status)) return { error: `The job is ${job.status.toLowerCase()}.` };
  await prisma.$transaction(async (tx) => {
    await tx.jobDocument.update({ where: { id: docId }, data: { received: false, receivedAt: null, receivedById: null } });
    await audit(tx, user, {
      action: "JOB_DOCUMENT_UNMARKED",
      module: "Jobs",
      entityType: "Job",
      entityId: jobId,
      reference: job.jobNumber,
      jobId,
      message: `${job.jobNumber}: "${doc.name}" marked as not received.`,
    });
  });
  refresh(jobId);
  return ok;
}

const addDocSchema = z.object({ name: z.string().trim().min(1, "Document name is required"), required: z.boolean() });

export async function addDocumentAction(jobId: string, _prev: State, formData: FormData): Promise<State> {
  const user = await requireJobAccess(jobId, "jobs.manage");
  const parsed = addDocSchema.safeParse({ name: formData.get("name") ?? "", required: formData.get("required") === "on" });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Invalid input" };
  const job = await loadJob(jobId);
  if (!isJobActive(job.status)) return { error: `The job is ${job.status.toLowerCase()}.` };
  await prisma.$transaction(async (tx) => {
    await tx.jobDocument.create({ data: { jobId, name: parsed.data.name, required: parsed.data.required } });
    await audit(tx, user, {
      action: "JOB_DOCUMENT_ADDED",
      module: "Jobs",
      entityType: "Job",
      entityId: jobId,
      reference: job.jobNumber,
      jobId,
      message: `${job.jobNumber}: added "${parsed.data.name}" to the checklist${parsed.data.required ? " (required)" : ""}.`,
    });
  });
  refresh(jobId);
  return ok;
}

// ---------------------------------------------------------------------------
// Tasks
// ---------------------------------------------------------------------------

const taskSchema = z.object({
  title: z.string().trim().min(1, "Task title is required"),
  assigneeId: z.string(),
  dueDate: z.string(),
  priority: z.enum(["LOW", "NORMAL", "HIGH", "URGENT"]),
});

export async function addTaskAction(jobId: string, _prev: State, formData: FormData): Promise<State> {
  const user = await requireJobAccess(jobId, "jobs.manage");
  const parsed = taskSchema.safeParse({
    title: formData.get("title") ?? "",
    assigneeId: formData.get("assigneeId") ?? "",
    dueDate: formData.get("dueDate") ?? "",
    priority: formData.get("priority") ?? "NORMAL",
  });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Invalid input" };
  const job = await prisma.job.findUniqueOrThrow({ where: { id: jobId }, include: { service: { select: { category: true } } } });
  if (!isJobActive(job.status) && job.status !== "COMPLETED") return { error: `The job is ${job.status.toLowerCase()}.` };
  if (parsed.data.assigneeId) {
    const cannot = await assignmentError(parsed.data.assigneeId, job.service.category);
    if (cannot) return { error: cannot };
  }
  await prisma.$transaction(async (tx) => {
    await tx.jobTask.create({
      data: {
        jobId,
        title: parsed.data.title,
        assigneeId: parsed.data.assigneeId || null,
        dueDate: parsed.data.dueDate ? new Date(parsed.data.dueDate) : null,
        priority: parsed.data.priority,
      },
    });
    await audit(tx, user, {
      action: "JOB_TASK_ADDED",
      module: "Jobs",
      entityType: "Job",
      entityId: jobId,
      reference: job.jobNumber,
      jobId,
      message: `${job.jobNumber}: task "${parsed.data.title}" added.`,
    });
  });
  refresh(jobId);
  return ok;
}

export async function setTaskStatusAction(jobId: string, taskId: string, status: "TODO" | "IN_PROGRESS" | "DONE"): Promise<State> {
  const user = await requireJobAccess(jobId, "jobs.manage");
  const task = await prisma.jobTask.findUniqueOrThrow({ where: { id: taskId }, include: { job: true } });
  if (task.jobId !== jobId) return { error: "Task not found." };
  if (task.job.status === "CLOSED" || task.job.status === "CANCELLED") return { error: `The job is ${task.job.status.toLowerCase()}.` };
  await prisma.$transaction(async (tx) => {
    await tx.jobTask.update({ where: { id: taskId }, data: { status, completedAt: status === "DONE" ? new Date() : null } });
    if (status === "DONE") {
      await audit(tx, user, {
        action: "JOB_TASK_DONE",
        module: "Jobs",
        entityType: "Job",
        entityId: jobId,
        reference: task.job.jobNumber,
        jobId,
        message: `${task.job.jobNumber}: task "${task.title}" completed.`,
      });
    }
  });
  refresh(jobId);
  return ok;
}

// ---------------------------------------------------------------------------
// Job details & service-specific fields
// ---------------------------------------------------------------------------

const optionalMoney = z.union([z.literal(""), z.coerce.number().min(0, "Amounts can't be negative")]);
const coreSchema = z.object({
  title: z.string().trim().min(1, "Title is required"),
  responsibleId: z.string(),
  priority: z.enum(["LOW", "NORMAL", "HIGH", "URGENT"]),
  dueDate: z.string(),
  estimatedRevenue: optionalMoney,
  estimatedCost: optionalMoney,
  shipmentId: z.string(),
});

export async function updateJobAction(jobId: string, _prev: State, formData: FormData): Promise<State> {
  const user = await requireJobAccess(jobId, "jobs.manage");
  const parsed = coreSchema.safeParse({
    title: formData.get("title") ?? "",
    responsibleId: formData.get("responsibleId") ?? "",
    priority: formData.get("priority") ?? "NORMAL",
    dueDate: formData.get("dueDate") ?? "",
    estimatedRevenue: formData.get("estimatedRevenue") ?? "",
    estimatedCost: formData.get("estimatedCost") ?? "",
    shipmentId: formData.get("shipmentId") ?? "",
  });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Invalid input" };
  const job = await loadJob(jobId);
  if (job.status === "CLOSED" || job.status === "CANCELLED") return { error: `The job is ${job.status.toLowerCase()}.` };
  if (parsed.data.responsibleId && parsed.data.responsibleId !== job.responsibleId) {
    const cannot = await assignmentError(parsed.data.responsibleId, job.service.category);
    if (cannot) return { error: cannot };
  }

  // Service-specific fields: validated against the service's field list.
  const details: Record<string, string | number | null> = {};
  for (const field of jobFields(job.service.code, parseFields(job.service.fields), detailsOf(job.details))) {
    const raw = String(formData.get(`field_${field.key}`) ?? "").trim();
    if (raw === "") {
      details[field.key] = null;
      continue;
    }
    if (field.type === "number") {
      const n = Number(raw);
      if (!Number.isFinite(n)) return { error: `${field.label} must be a number.` };
      details[field.key] = n;
    } else if (field.type === "date") {
      if (Number.isNaN(new Date(raw).getTime())) return { error: `${field.label} must be a date.` };
      details[field.key] = raw;
    } else if (field.type === "select" && field.options && !field.options.includes(raw)) {
      return { error: `Choose a valid ${field.label}.` };
    } else {
      details[field.key] = raw.slice(0, 2000);
    }
  }
  if (parsed.data.shipmentId) {
    const shipment = await prisma.shipment.findUnique({ where: { id: parsed.data.shipmentId } });
    if (!shipment || shipment.clientId !== job.clientId) return { error: "That shipment belongs to a different client." };
  }

  const changes = {
    title: parsed.data.title,
    responsibleId: parsed.data.responsibleId || null,
    priority: parsed.data.priority,
    dueDate: parsed.data.dueDate ? new Date(parsed.data.dueDate) : null,
    estimatedRevenue: parsed.data.estimatedRevenue === "" ? null : parsed.data.estimatedRevenue,
    estimatedCost: parsed.data.estimatedCost === "" ? null : parsed.data.estimatedCost,
    shipmentId: parsed.data.shipmentId || null,
  };
  await prisma.$transaction(async (tx) => {
    await tx.job.update({ where: { id: jobId }, data: { ...changes, details: { ...detailsOf(job.details), ...details } as Prisma.InputJsonValue } });
    await audit(tx, user, {
      action: "JOB_UPDATED",
      module: "Jobs",
      entityType: "Job",
      entityId: jobId,
      reference: job.jobNumber,
      jobId,
      message: `${job.jobNumber}: details updated.`,
      before: { details: detailsOf(job.details), responsibleId: job.responsibleId, dueDate: job.dueDate?.toISOString() ?? null } as Prisma.InputJsonValue,
      after: { details, responsibleId: changes.responsibleId, dueDate: changes.dueDate?.toISOString() ?? null } as Prisma.InputJsonValue,
    });
  });
  refresh(jobId);
  return ok;
}

// ---------------------------------------------------------------------------
// Billing: invoice a job (on a new invoice or a client's open draft)
// ---------------------------------------------------------------------------

const billSchema = z.object({
  target: z.string().min(1),
  expenseIds: z.array(z.string()),
  feeDescription: z.string().trim(),
  feeAmount: z.union([z.literal(""), z.coerce.number().positive("The service fee must be greater than zero")]),
});

export async function invoiceJobAction(jobId: string, _prev: State, formData: FormData): Promise<State> {
  const user = await requireJobAccess(jobId, "invoices.manage");
  const parsed = billSchema.safeParse({
    target: formData.get("target") ?? "new",
    expenseIds: formData.getAll("expenseIds"),
    feeDescription: formData.get("feeDescription") ?? "",
    feeAmount: formData.get("feeAmount") ?? "",
  });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Invalid input" };
  const d = parsed.data;

  const job = await prisma.job.findUniqueOrThrow({
    where: { id: jobId },
    include: {
      client: true,
      service: true,
      expenses: { include: { invoiceItem: { include: { invoice: true } } } },
    },
  });
  if (job.status === "CANCELLED" || job.status === "CLOSED") return { error: `The job is ${job.status.toLowerCase()}.` };
  if (!canInvoice(job.financeStatus as FinanceStatus)) {
    return { error: `Finance must accept this job before it is invoiced (now: ${FINANCE_STATUS_LABEL[job.financeStatus as FinanceStatus].toLowerCase()}).` };
  }
  // Service charges Operations proposed and Finance accepted are billed once.
  const service = await unbilledServiceCharges(jobId);

  const chosen = job.expenses.filter((e) => d.expenseIds.includes(e.id));
  if (chosen.length !== d.expenseIds.length) return { error: "One of the selected costs doesn't belong to this job." };
  for (const e of chosen) {
    if (e.billingType === "NON_BILLABLE") return { error: `"${e.description}" is a company cost and can't be re-charged.` };
    if (e.status === "REJECTED") return { error: `"${e.description}" was rejected.` };
    if (isExpenseBilled((e.invoiceItem?.invoice.status as InvoiceStatus | undefined) ?? null)) {
      return { error: `"${e.description}" is already on invoice ${e.invoiceItem?.invoice.invoiceNumber}.` };
    }
  }
  const lines: Prisma.InvoiceItemCreateWithoutInvoiceInput[] = [];
  for (const e of chosen) {
    lines.push({
      description: `${e.description.replace(/\s*\(ER-\d{4}-\d+\)/, "")} (re-charged at cost)`,
      quantity: 1,
      unitPrice: e.amount,
      job: { connect: { id: job.id } },
      sourceExpense: { connect: { id: e.id } },
    });
    if (e.billingType === "BILLABLE_WITH_MARKUP" && Number(e.markupAmount) > 0) {
      lines.push({ description: `Handling / service fee -- ${e.description}`, quantity: 1, unitPrice: e.markupAmount, job: { connect: { id: job.id } } });
    }
  }
  for (const c of service?.charges ?? []) {
    lines.push({ description: `${c.description} (${job.jobNumber})`, quantity: 1, unitPrice: c.amount, job: { connect: { id: job.id } } });
  }
  if (d.feeAmount !== "") {
    lines.push({
      description: d.feeDescription || `${job.service.name} -- service fee (${job.jobNumber})`,
      quantity: 1,
      unitPrice: d.feeAmount,
      job: { connect: { id: job.id } },
    });
  }
  if (lines.length === 0) return { error: "Choose costs to re-charge and/or enter a service fee." };
  const serviceHandoverId = service?.handoverId ?? null;

  let draftInvoiceId: string | null = null;
  if (d.target !== "new") {
    const draft = await prisma.invoice.findUnique({ where: { id: d.target } });
    if (!draft || draft.clientId !== job.clientId || draft.status !== "DRAFT") return { error: "Choose one of this client's draft invoices." };
    draftInvoiceId = draft.id;
  }

  const invoice = await prisma.$transaction(async (tx) => {
    // A cost previously billed on a cancelled invoice is released so it can be billed again.
    for (const e of chosen) {
      if (e.invoiceItem) await tx.invoiceItem.update({ where: { id: e.invoiceItem.id }, data: { sourceExpenseId: null } });
    }
    let inv;
    if (draftInvoiceId) {
      // New lines need a fresh approval.
      inv = await tx.invoice.update({ where: { id: draftInvoiceId }, data: { items: { create: lines }, ...CLEAR_INVOICE_APPROVAL } });
    } else {
      const due = new Date();
      due.setDate(due.getDate() + (job.client.paymentTermsDays ?? 14));
      inv = await tx.invoice.create({
        data: {
          invoiceNumber: await nextInvoiceNumber(tx),
          clientId: job.clientId,
          shipmentId: job.shipmentId,
          dueDate: due,
          items: { create: lines },
        },
      });
    }
    if (serviceHandoverId) await tx.financeHandover.update({ where: { id: serviceHandoverId }, data: { serviceChargesInvoiceId: inv.id } });
    const total = lines.reduce((s, l) => s + Number(l.quantity ?? 1) * Number(l.unitPrice), 0);
    await audit(tx, user, {
      action: "JOB_INVOICED",
      module: "Billing",
      entityType: "Invoice",
      entityId: inv.id,
      reference: inv.invoiceNumber,
      jobId,
      message: `${job.jobNumber}: ${lines.length} line(s) totalling ${total.toFixed(2)} added to draft invoice ${inv.invoiceNumber}.`,
    });
    return inv;
  });

  refresh(jobId);
  revalidatePath(`/invoices/${invoice.id}`);
  revalidatePath("/invoices");
  return ok;
}

// ---------------------------------------------------------------------------
// Freight route: Airport or Seaport procedure
// ---------------------------------------------------------------------------

// Replaces a freight job's stages, document checklist, open template tasks
// and shipment fields with the standard Airport or Seaport procedure.
// Documents already received or waived are always kept. Once work has
// started (a stage done or skipped) only a manager can switch, and the
// stages restart from the first step of the new procedure.
export async function setFreightRouteAction(jobId: string, mode: string): Promise<State> {
  const user = await requireJobAccess(jobId, "jobs.manage");
  if (!isFreightMode(mode)) return { error: "Choose Airport or Seaport." };
  const job = await prisma.job.findUniqueOrThrow({ where: { id: jobId }, include: { stages: true, documents: true, tasks: true, service: true } });
  const kind = freightKindOf(job.service.code);
  if (!kind) return { error: "This service doesn't follow an airport / seaport procedure." };
  if (!isJobActive(job.status)) return { error: `The job is ${job.status.toLowerCase()}.` };
  const details = detailsOf(job.details);
  const current = jobFreightMode(details);
  if (current === mode) return { error: "The job already follows that procedure." };
  const started = job.stages.some((st) => st.status === "DONE" || st.status === "SKIPPED");
  if (started && !hasPermission(user.grant, "jobs.supervise")) {
    return { error: "Work has already started on this job -- ask a manager to change the route (the stages restart)." };
  }

  const proc = freightProcedure(kind, mode);
  await prisma.$transaction(async (tx) => {
    await applyFreightRoute(tx, job, kind, mode, new Date());
    await audit(tx, user, {
      action: "JOB_ROUTE_SET",
      module: "Jobs",
      entityType: "Job",
      entityId: jobId,
      reference: job.jobNumber,
      jobId,
      message: `${job.jobNumber}: ${current ? "changed to" : "set to"} the ${procedureLabel(kind, mode).slice(2)} procedure${started ? " (stages restarted)" : ""}.`,
      before: { mode: current, stages: job.stages.map((st) => `${st.name}: ${st.status}`) } as Prisma.InputJsonValue,
      after: { mode, stages: proc.stages.map((st) => st.name) } as Prisma.InputJsonValue,
    });
  });
  refresh(jobId);
  return ok;
}

// ---------------------------------------------------------------------------
// Duty / tax exemption: ministry route
// ---------------------------------------------------------------------------

export async function setExemptionRouteAction(jobId: string, _prev: State, formData: FormData): Promise<State> {
  const user = await requireJobAccess(jobId, "jobs.manage");
  const job = await prisma.job.findUniqueOrThrow({ where: { id: jobId }, include: { stages: true, documents: true, service: true } });
  if (!isExemptionService(job.service.code)) return { error: "This job is not a tax / duty exemption." };
  if (!isJobActive(job.status)) return { error: `The job is ${job.status.toLowerCase()}.` };
  // Only line ministries the admin has set up (plus any already on this job's route).
  const offered = [...new Set([...(await lineMinistries()), ...(jobExemptionRoute(detailsOf(job.details)) ?? [])])];
  const route = parseRoute(formData.getAll("ministries"), offered);
  const details = detailsOf(job.details);
  const current = jobExemptionRoute(details);
  if (current && current.join() === route.join()) return { error: "The job already follows that route." };
  const started = job.stages.some((st) => st.status === "DONE" || st.status === "SKIPPED");
  if (started && !hasPermission(user.grant, "jobs.supervise")) {
    return { error: "Work has already started on this case -- ask a manager to change the ministry route (the stages restart)." };
  }
  const proc = exemptionProcedure(route);
  const now = new Date();
  await prisma.$transaction(async (tx) => {
    await replaceWorkflow(tx, job, proc.stages, proc.documents, now);
    await tx.job.update({ where: { id: jobId }, data: { details: { ...details, exemptionRoute: route } as Prisma.InputJsonValue } });
    await audit(tx, user, {
      action: "JOB_ROUTE_SET",
      module: "Jobs",
      entityType: "Job",
      entityId: jobId,
      reference: job.jobNumber,
      jobId,
      message: `${job.jobNumber}: ministry route ${current ? "changed to" : "set to"} ${routeLabel(route)}${started ? " (stages restarted)" : ""}.`,
      before: { route: current, stages: job.stages.map((st) => `${st.name}: ${st.status}`) } as Prisma.InputJsonValue,
      after: { route, stages: proc.stages.map((st) => st.name) } as Prisma.InputJsonValue,
    });
  });
  refresh(jobId);
  return ok;
}

// An exemption for a cargo / transport operation: same client and request,
// numbered after the operation (JOB-LOG-2026-0004-EX).
export async function createLinkedExemptionAction(parentJobId: string): Promise<State> {
  const user = await requireJobAccess(parentJobId, "jobs.manage");
  const parent = await prisma.job.findUniqueOrThrow({ where: { id: parentJobId }, include: { service: true } });
  if (!canHaveLinkedExemption(parent.service.category)) return { error: "Exemptions are linked to cargo or transport operations." };
  if (parent.status === "CANCELLED") return { error: "The operation is cancelled." };
  const service = await prisma.serviceDefinition.findFirst({ where: { code: "TAX_EXEMPTION", active: true } });
  if (!service) return { error: "The Tax Exemption service is not in the service catalog (or is switched off)." };
  const taken = new Set((await prisma.job.findMany({ where: { jobNumber: { startsWith: `${parent.jobNumber}-EX` } }, select: { jobNumber: true } })).map((j) => j.jobNumber));
  const created = await prisma.$transaction((tx) =>
    createJob(tx, user, {
      clientId: parent.clientId,
      serviceId: service.id,
      title: `Tax / duty exemption — ${parent.title}`,
      priority: parent.priority,
      responsibleId: parent.responsibleId,
      serviceRequestId: parent.serviceRequestId,
      jobNumber: linkedExemptionNumber(parent.jobNumber, taken),
      details: { linkedJobId: parent.id },
    }),
  );
  refresh(parentJobId);
  redirect(`/jobs/${created.id}`);
}

// ---------------------------------------------------------------------------
// Stage notes and missing-document requests (any stage, any job)
// ---------------------------------------------------------------------------

export async function addStageNoteAction(jobId: string, stageId: string, _prev: State, formData: FormData): Promise<State> {
  const user = await requireJobAccess(jobId, "jobs.manage");
  const text = String(formData.get("text") ?? "").trim().slice(0, 2000);
  if (!text) return { error: "Write the note first." };
  const job = await loadJob(jobId);
  const stage = job.stages.find((st) => st.id === stageId);
  if (!stage) return { error: "Stage not found." };
  if (job.status === "CLOSED" || job.status === "CANCELLED") return { error: `The job is ${job.status.toLowerCase()}.` };
  const now = new Date();
  await prisma.$transaction(async (tx) => {
    await tx.jobStage.update({ where: { id: stageId }, data: { note: appendNote(stage.note, text, now, user.name) } });
    await audit(tx, user, { action: "JOB_STAGE_NOTE", module: "Jobs", entityType: "Job", entityId: jobId, reference: job.jobNumber, jobId, message: `${job.jobNumber}, "${stage.name}": ${text}` });
  });
  refresh(jobId);
  return ok;
}

export async function requestMissingDocumentsAction(jobId: string, stageId: string, _prev: State, formData: FormData): Promise<State> {
  const user = await requireJobAccess(jobId, "jobs.manage");
  const requestedBy = String(formData.get("requestedBy") ?? "").trim().slice(0, 120);
  const items = String(formData.get("items") ?? "")
    .split("\n")
    .map((l) => l.trim().slice(0, 150))
    .filter(Boolean);
  if (!requestedBy) return { error: "Who is asking? (e.g. Ministry of Health)" };
  if (items.length === 0) return { error: "Write what is missing -- one document per line." };
  const job = await loadJob(jobId);
  const stage = job.stages.find((st) => st.id === stageId);
  if (!stage) return { error: "Stage not found." };
  if (!isJobActive(job.status)) return { error: `The job is ${job.status.toLowerCase()}.` };
  const have = new Set(job.documents.map((d) => d.name.trim().toLowerCase()));
  const now = new Date();
  await prisma.$transaction(async (tx) => {
    for (const item of items) {
      if (have.has(item.toLowerCase())) {
        // Already on the checklist: make sure it is required and not received yet.
        const d = job.documents.find((x) => x.name.trim().toLowerCase() === item.toLowerCase())!;
        if (!d.received) await tx.jobDocument.update({ where: { id: d.id }, data: { required: true, waived: false, waivedReason: null, note: `Requested by ${requestedBy}` } });
      } else {
        await tx.jobDocument.create({ data: { jobId, name: item, required: true, note: `Requested by ${requestedBy}` } });
      }
    }
    await tx.jobStage.update({
      where: { id: stageId },
      data: { note: appendNote(stage.note, `⚠ Missing documents requested by ${requestedBy}: ${items.join("; ")}`, now, user.name) },
    });
    await audit(tx, user, {
      action: "JOB_DOCUMENTS_REQUESTED",
      module: "Jobs",
      entityType: "Job",
      entityId: jobId,
      reference: job.jobNumber,
      jobId,
      message: `${job.jobNumber}: ${requestedBy} asked for ${items.join(", ")} (stage "${stage.name}").`,
    });
  });
  refresh(jobId);
  return ok;
}
