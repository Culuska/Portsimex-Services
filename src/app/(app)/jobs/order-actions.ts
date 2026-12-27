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
      message: `${job.jobNumber}: order details updated${parsed.lines.length ? ` (${parsed.lines.length} ${form.lines?.itemLabel.toLowerCase()} row${parsed.lines.length === 1 ? "" : "s"})` : ""}${Object.keys(files).length ? `, ${Object.keys(files).length} private document(s) uploaded` : ""}.`,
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
