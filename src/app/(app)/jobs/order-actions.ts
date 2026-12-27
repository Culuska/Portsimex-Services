"use server";

// Saves a job's service-specific order details and rows (Import, MEV ...).
import { revalidatePath } from "next/cache";
import type { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { requireJobAccess } from "@/lib/session";
import { audit } from "@/lib/audit";
import { uploadJobFile } from "@/lib/blob";
import { detailsOf } from "@/lib/jobs";
import { serviceForm } from "@/lib/service-forms";
import { parseServiceForm, readFormData } from "@/lib/service-forms/engine";
import { optionLists, saveOrder } from "@/lib/service-forms/server";
import { billableTopUp } from "@/lib/service-forms/forms/topup";
import { chargesLocked, type FinanceStatus } from "@/lib/handover-rules";

type State = { error: string | null };

const MAX_FILE = 4 * 1024 * 1024;
const FILE_TYPES = ["application/pdf", "image/jpeg", "image/png"];

export async function saveOrderDetailsAction(jobId: string, _prev: State, formData: FormData): Promise<State> {
  const user = await requireJobAccess(jobId, "jobs.manage");
  const job = await prisma.job.findUniqueOrThrow({ where: { id: jobId }, include: { service: true } });
  const form = serviceForm(job.service.formKey);
  if (!form) return { error: "This service has no order form." };
  if (job.status === "CLOSED" || job.status === "CANCELLED") return { error: `The job is ${job.status.toLowerCase()}.` };
  if (chargesLocked(job.financeStatus as FinanceStatus)) return { error: "Finance holds this job -- ask Finance to return it before changing the order." };

  const rowCount = Math.min(Number(formData.get("lineCount") ?? 0) || 0, 200);
  const { input, rows } = readFormData(form, formData, rowCount);
  const parsed = parseServiceForm(form, input, rows, await optionLists());
  if (parsed.errors.length) return { error: parsed.errors.slice(0, 4).join(" ") };

  // Private copies (passport bio page, ID, licence): checked, then uploaded.
  const files: Record<number, { url: string; fileName: string }> = {};
  if (form.lines?.fileLabel) {
    for (let i = 0; i < rowCount; i++) {
      const f = formData.get(`l.${i}.file`);
      if (!(f instanceof File) || f.size === 0) continue;
      if (f.size > MAX_FILE) return { error: `${form.lines.itemLabel} ${i + 1}: the file is larger than 4 MB.` };
      if (!FILE_TYPES.includes(f.type)) return { error: `${form.lines.itemLabel} ${i + 1}: upload a PDF, JPG or PNG.` };
      try {
        files[i] = await uploadJobFile(f, `${jobId}/private`);
      } catch {
        return { error: "The file couldn't be stored. Try again." };
      }
    }
  }

  let error: string | null = null;
  await prisma.$transaction(async (tx) => {
    error = await saveOrder(tx, jobId, form, parsed, user.id, files);
    if (error) throw new Error(error);
    await audit(tx, user, {
      action: "ORDER_DETAILS_UPDATED",
      module: "Jobs",
      entityType: "Job",
      entityId: jobId,
      reference: job.jobNumber,
      jobId,
      message: `${job.jobNumber}: order details updated${parsed.lines.length ? ` (${parsed.lines.length} ${form.lines?.itemLabel.replace(/^[A-Z][a-z]/, (c) => c.toLowerCase())} row${parsed.lines.length === 1 ? "" : "s"})` : ""}${Object.keys(files).length ? `, ${Object.keys(files).length} private document(s) uploaded` : ""}.`,
      before: { details: detailsOf(job.details) } as Prisma.InputJsonValue,
      after: { details: parsed.details } as Prisma.InputJsonValue,
    });
  }).catch((e) => {
    error = error ?? (e instanceof Error ? e.message : "Couldn't save.");
  });
  if (error) return { error };
  revalidatePath(`/jobs/${jobId}`);
  return { error: null };
}

// A successful top-up is never changed: a mistake is corrected by a reversal,
// a new row linked to it (one per top-up -- the link is unique). The
// original stops being billed; both stay on the job and in History.
export async function reverseLineAction(jobId: string, _prev: State, formData: FormData): Promise<State> {
  const user = await requireJobAccess(jobId, "jobs.manage");
  const job = await prisma.job.findUniqueOrThrow({ where: { id: jobId }, select: { jobNumber: true, status: true, financeStatus: true } });
  if (job.status === "CLOSED" || job.status === "CANCELLED") return { error: `The job is ${job.status.toLowerCase()}.` };
  if (chargesLocked(job.financeStatus as FinanceStatus)) return { error: "Finance holds this job -- ask Finance to return it before recording a reversal." };
  const lineId = String(formData.get("lineId") ?? "");
  const reason = String(formData.get("reason") ?? "").trim().slice(0, 300);
  const reversalReference = String(formData.get("reversalReference") ?? "").trim().slice(0, 100) || null;
  if (reason.length < 3) return { error: "Say why the top-up is reversed." };
  const line = await prisma.jobLine.findFirst({ where: { id: lineId, jobId, kind: "TOPUP" }, include: { reversedBy: { select: { id: true } } } });
  if (!line) return { error: "That top-up isn't on this job." };
  if (!billableTopUp({ status: line.status, reversalOfId: line.reversalOfId, reversedBy: !!line.reversedBy })) return { error: "Only a successful top-up that hasn't been reversed can be reversed." };

  try {
    await prisma.$transaction(async (tx) => {
      const last = await tx.jobLine.findFirst({ where: { jobId, kind: "TOPUP" }, orderBy: { position: "desc" }, select: { position: true } });
      const orig = (line.data ?? {}) as Record<string, unknown>;
      const reversal = await tx.jobLine.create({
        data: {
          jobId,
          kind: "TOPUP",
          position: (last?.position ?? 0) + 1,
          data: { phone: orig.phone ?? null, type: orig.type ?? null, bundle: orig.bundle ?? null, amount: -Number(line.amount ?? 0), status: "REVERSED", reason, transactionId: reversalReference } as Prisma.InputJsonValue,
          status: "REVERSED",
          reference: reversalReference,
          amount: -Number(line.amount ?? 0),
          reversalOfId: line.id,
          createdById: user.id,
        },
      });
      await audit(tx, user, {
        action: "TOPUP_REVERSED",
        module: "Jobs",
        entityType: "JobLine",
        entityId: reversal.id,
        reference: job.jobNumber,
        jobId,
        message: `${job.jobNumber}: top-up ${String(orig.phone ?? "")} (TX ${line.reference ?? "-"}, ${Number(line.amount ?? 0).toFixed(2)}) reversed -- ${reason}.`,
        before: { lineId: line.id, status: line.status, amount: Number(line.amount ?? 0), reference: line.reference } as Prisma.InputJsonValue,
        after: { reversalId: reversal.id, reason, reversalReference } as Prisma.InputJsonValue,
      });
    });
  } catch (e) {
    if (e && typeof e === "object" && "code" in e && e.code === "P2002") return { error: "This top-up was already reversed." };
    throw e;
  }
  revalidatePath(`/jobs/${jobId}`);
  return { error: null };
}
