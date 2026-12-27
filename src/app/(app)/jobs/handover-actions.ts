"use server";

// Operations -> Finance handover: Operations sends a completed job to
// Finance; Finance accepts it (billing may start) or returns it with what to
// fix. After acceptance Operations can only change charges through an
// amendment that Finance approves. Every step is a new or answered round in
// finance_handovers, so the history is never overwritten.

import { z } from "zod";
import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/prisma";
import { hasPermission } from "@/lib/permission-catalog";
import { requireJobAccess } from "@/lib/session";
import { audit } from "@/lib/audit";
import { canSubmit, handoverBlocker, parseServiceCharges, type FinanceStatus } from "@/lib/handover-rules";
import { jobChecklist, notify, usersWithPermission } from "@/lib/handover";

type State = { error: string | null };
const ok: State = { error: null };

function refresh(jobId: string) {
  revalidatePath(`/jobs/${jobId}`);
  revalidatePath("/jobs");
  revalidatePath("/finance/handover");
  revalidatePath("/");
}

async function jobOf(jobId: string) {
  return prisma.job.findUniqueOrThrow({ where: { id: jobId }, select: { id: true, jobNumber: true, status: true, financeStatus: true, responsibleId: true, client: { select: { name: true } } } });
}

async function latestRound(jobId: string) {
  return prisma.financeHandover.findFirst({ where: { jobId }, orderBy: { round: "desc" } });
}

// ---------------------------------------------------------------------------
// Operations: send to Finance
// ---------------------------------------------------------------------------

export async function submitHandoverAction(jobId: string, _prev: State, formData: FormData): Promise<State> {
  const user = await requireJobAccess(jobId, "jobs.manage");
  // The officer's completed file is reviewed by an Operations Manager, who sends it to Finance.
  if (!hasPermission(user.grant, "jobs.supervise")) return { error: "Only an Operations Manager can send a job to Finance -- your completed job is waiting for their review." };
  const job = await jobOf(jobId);
  if (!canSubmit(job.financeStatus as FinanceStatus)) return { error: "Finance already has this job." };

  const confirmed = formData.getAll("confirm").map(String);
  const { items, billingTotal, costTotal, orderCharges } = await jobChecklist(jobId);
  const blocker = handoverBlocker(items, confirmed);
  if (blocker) return { error: blocker };

  const parsed = parseServiceCharges(formData.getAll("chargeDescription").map(String), formData.getAll("chargeAmount").map(String));
  if ("error" in parsed) return { error: parsed.error };
  const note = String(formData.get("note") ?? "").trim().slice(0, 2000) || null;
  // Rows the service bills itself (successful top-ups) come first, worked out
  // here on the server -- never taken from the browser.
  const charges = [...orderCharges, ...parsed.charges];
  const serviceTotal = charges.reduce((s, c) => s + c.amount, 0);
  if (billingTotal + serviceTotal <= 0) {
    return { error: "There is nothing to bill: add the Portsimex service charge, or record the costs to re-charge first." };
  }

  const confirmedLabels = items.filter((i) => i.kind === "confirm" && confirmed.includes(i.key)).map((i) => i.label);
  const warnings = items.filter((i) => i.kind === "auto" && i.level === "warn" && !i.ok).map((i) => `${i.label}: ${i.detail ?? "no"}`);

  await prisma.$transaction(async (tx) => {
    const last = await tx.financeHandover.findFirst({ where: { jobId }, orderBy: { round: "desc" }, select: { round: true } });
    const round = (last?.round ?? 0) + 1;
    await tx.financeHandover.create({
      data: {
        jobId,
        round,
        submittedById: user.id,
        note,
        confirmations: [...confirmedLabels, ...warnings.map((w) => `WARNING -- ${w}`)],
        serviceCharges: charges,
        billingTotal: Math.round((billingTotal + serviceTotal) * 100) / 100,
        costTotal,
      },
    });
    await tx.job.update({ where: { id: jobId }, data: { financeStatus: "PENDING_REVIEW" } });
    await audit(tx, user, {
      action: "JOB_SENT_TO_FINANCE",
      module: "Finance handover",
      entityType: "Job",
      entityId: jobId,
      reference: job.jobNumber,
      jobId,
      before: { financeStatus: job.financeStatus },
      after: { financeStatus: "PENDING_REVIEW", round, serviceCharges: charges },
      message: `${job.jobNumber} sent to Finance (round ${round}): ${(billingTotal + serviceTotal).toFixed(2)} to bill, ${costTotal.toFixed(2)} costs.`,
    });
    await notify(tx, (await usersWithPermission("invoices.manage", tx)).filter((id) => id !== user.id), jobId, `${job.jobNumber} (${job.client.name}) was sent to Finance for checking.`);
  });
  refresh(jobId);
  return ok;
}

// ---------------------------------------------------------------------------
// Finance: check, accept or return
// ---------------------------------------------------------------------------

export async function startReviewAction(jobId: string): Promise<State> {
  const user = await requireJobAccess(jobId, "invoices.manage");
  const job = await jobOf(jobId);
  if (job.financeStatus !== "PENDING_REVIEW") return { error: "This job isn't waiting for Finance." };
  const round = await latestRound(jobId);
  if (!round) return { error: "No handover found." };
  await prisma.$transaction(async (tx) => {
    await tx.financeHandover.update({ where: { id: round.id }, data: { reviewStartedAt: new Date(), reviewedById: user.id } });
    await tx.job.update({ where: { id: jobId }, data: { financeStatus: "UNDER_REVIEW" } });
    await audit(tx, user, {
      action: "FINANCE_REVIEW_STARTED",
      module: "Finance handover",
      entityType: "Job",
      entityId: jobId,
      reference: job.jobNumber,
      jobId,
      message: `${user.name} started checking ${job.jobNumber} (round ${round.round}).`,
    });
  });
  refresh(jobId);
  return ok;
}

// The person who sent the file can't also accept it (unless the Super Admin).
function selfReviewError(user: { id: string; grant: { superAdmin: boolean } }, submittedById: string | null) {
  return submittedById === user.id && !user.grant.superAdmin ? "You sent this file to Finance, so another Finance user must check it." : null;
}

export async function acceptHandoverAction(jobId: string, _prev: State, formData: FormData): Promise<State> {
  const user = await requireJobAccess(jobId, "invoices.manage");
  const job = await jobOf(jobId);
  if (job.financeStatus !== "PENDING_REVIEW" && job.financeStatus !== "UNDER_REVIEW") return { error: "This job isn't waiting for Finance." };
  const round = await latestRound(jobId);
  if (!round || round.outcome !== "PENDING") return { error: "No open handover to accept." };
  const self = selfReviewError(user, round.submittedById);
  if (self) return { error: self };
  const note = String(formData.get("note") ?? "").trim().slice(0, 2000) || null;

  await prisma.$transaction(async (tx) => {
    await tx.financeHandover.update({
      where: { id: round.id },
      data: { outcome: "ACCEPTED", reviewedAt: new Date(), reviewedById: user.id, reviewNote: note, reviewStartedAt: round.reviewStartedAt ?? new Date() },
    });
    await tx.job.update({ where: { id: jobId }, data: { financeStatus: "ACCEPTED" } });
    await audit(tx, user, {
      action: "FINANCE_ACCEPTED",
      module: "Finance handover",
      entityType: "Job",
      entityId: jobId,
      reference: job.jobNumber,
      jobId,
      before: { financeStatus: job.financeStatus },
      after: { financeStatus: "ACCEPTED" },
      message: `Finance accepted ${job.jobNumber} (round ${round.round}).${note ? ` Note: ${note}` : ""}`,
    });
    const back = [round.submittedById, job.responsibleId].filter((x): x is string => !!x && x !== user.id);
    await notify(tx, back, jobId, `Finance accepted ${job.jobNumber}. Charges are now locked; invoicing can start.`);
  });
  refresh(jobId);
  return ok;
}

const returnSchema = z.object({
  reason: z.string().trim().min(5, "Say what is wrong (at least a few words)").max(2000),
  corrections: z.string().trim().max(2000),
  deadline: z.string(),
});

export async function returnHandoverAction(jobId: string, _prev: State, formData: FormData): Promise<State> {
  const user = await requireJobAccess(jobId, "invoices.manage");
  const parsed = returnSchema.safeParse({ reason: formData.get("reason") ?? "", corrections: formData.get("corrections") ?? "", deadline: formData.get("deadline") ?? "" });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Invalid input" };
  const job = await jobOf(jobId);
  if (job.financeStatus !== "PENDING_REVIEW" && job.financeStatus !== "UNDER_REVIEW") return { error: "This job isn't waiting for Finance." };
  const round = await latestRound(jobId);
  if (!round || round.outcome !== "PENDING") return { error: "No open handover to return." };
  const deadline = parsed.data.deadline ? new Date(parsed.data.deadline) : null;
  if (deadline && Number.isNaN(deadline.getTime())) return { error: "The deadline isn't a valid date." };

  await prisma.$transaction(async (tx) => {
    await tx.financeHandover.update({
      where: { id: round.id },
      data: {
        outcome: "RETURNED",
        reviewedAt: new Date(),
        reviewedById: user.id,
        returnReason: parsed.data.reason,
        requiredCorrections: parsed.data.corrections || null,
        correctionDeadline: deadline,
        returnedToId: round.submittedById,
        reviewStartedAt: round.reviewStartedAt ?? new Date(),
      },
    });
    await tx.job.update({ where: { id: jobId }, data: { financeStatus: "RETURNED" } });
    await audit(tx, user, {
      action: "FINANCE_RETURNED",
      module: "Finance handover",
      entityType: "Job",
      entityId: jobId,
      reference: job.jobNumber,
      jobId,
      before: { financeStatus: job.financeStatus },
      after: { financeStatus: "RETURNED" },
      message: `Finance returned ${job.jobNumber} (round ${round.round}): ${parsed.data.reason}`,
    });
    const back = [round.submittedById, job.responsibleId].filter((x): x is string => !!x && x !== user.id);
    await notify(tx, back, jobId, `Finance returned ${job.jobNumber}: ${parsed.data.reason}`);
  });
  refresh(jobId);
  return ok;
}

// ---------------------------------------------------------------------------
// Changing charges after acceptance
// ---------------------------------------------------------------------------

export async function requestAmendmentAction(jobId: string, _prev: State, formData: FormData): Promise<State> {
  const user = await requireJobAccess(jobId, "jobs.manage");
  const reason = String(formData.get("reason") ?? "").trim();
  if (reason.length < 5) return { error: "Explain which charge must change and why." };
  const job = await jobOf(jobId);
  if (job.financeStatus !== "ACCEPTED") return { error: "A charge change can only be requested after Finance accepted the job." };

  await prisma.$transaction(async (tx) => {
    const last = await tx.financeHandover.findFirst({ where: { jobId }, orderBy: { round: "desc" }, select: { round: true } });
    const round = (last?.round ?? 0) + 1;
    await tx.financeHandover.create({ data: { jobId, round, kind: "AMENDMENT", submittedById: user.id, note: reason.slice(0, 2000) } });
    await tx.job.update({ where: { id: jobId }, data: { financeStatus: "AMENDMENT_REQUESTED" } });
    await audit(tx, user, {
      action: "CHARGE_CHANGE_REQUESTED",
      module: "Finance handover",
      entityType: "Job",
      entityId: jobId,
      reference: job.jobNumber,
      jobId,
      message: `${user.name} asked Finance to change charges on ${job.jobNumber}: ${reason}`,
    });
    await notify(tx, (await usersWithPermission("invoices.manage", tx)).filter((id) => id !== user.id), jobId, `${job.jobNumber}: Operations asked to change charges -- ${reason}`);
  });
  refresh(jobId);
  return ok;
}

export async function decideAmendmentAction(jobId: string, approve: boolean, _prev: State, formData: FormData): Promise<State> {
  const user = await requireJobAccess(jobId, "invoices.manage");
  const job = await jobOf(jobId);
  if (job.financeStatus !== "AMENDMENT_REQUESTED") return { error: "There is no charge change to decide." };
  const round = await latestRound(jobId);
  if (!round || round.kind !== "AMENDMENT" || round.outcome !== "PENDING") return { error: "There is no charge change to decide." };
  const self = selfReviewError(user, round.submittedById);
  if (self) return { error: self };
  const note = String(formData.get("note") ?? "").trim().slice(0, 2000) || null;
  if (!approve && !note) return { error: "Say why the change is declined." };
  const to = approve ? "RETURNED" : "ACCEPTED";

  await prisma.$transaction(async (tx) => {
    await tx.financeHandover.update({
      where: { id: round.id },
      data: { outcome: approve ? "AMENDMENT_APPROVED" : "AMENDMENT_DECLINED", reviewedAt: new Date(), reviewedById: user.id, reviewNote: note, returnedToId: approve ? round.submittedById : null },
    });
    await tx.job.update({ where: { id: jobId }, data: { financeStatus: to } });
    await audit(tx, user, {
      action: approve ? "CHARGE_CHANGE_APPROVED" : "CHARGE_CHANGE_DECLINED",
      module: "Finance handover",
      entityType: "Job",
      entityId: jobId,
      reference: job.jobNumber,
      jobId,
      before: { financeStatus: job.financeStatus },
      after: { financeStatus: to },
      message: approve
        ? `Finance approved changing charges on ${job.jobNumber}; Operations can correct and send it again.${note ? ` Note: ${note}` : ""}`
        : `Finance declined the charge change on ${job.jobNumber}: ${note}`,
    });
    if (round.submittedById && round.submittedById !== user.id) {
      await notify(tx, [round.submittedById], jobId, approve ? `${job.jobNumber}: charge change approved -- correct the charges and send it to Finance again.` : `${job.jobNumber}: charge change declined -- ${note}`);
    }
  });
  refresh(jobId);
  return ok;
}
