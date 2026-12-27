"use server";

// The exemption record: the final authorisation, the government duty
// amounts (never Portsimex income) and delivery of the certificate.
import { revalidatePath } from "next/cache";
import type { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { requireJobAccess } from "@/lib/session";
import { audit } from "@/lib/audit";
import { detailsOf } from "@/lib/jobs";
import { checkExemptionRecord, isExemptionService, type ExemptionRecord } from "@/lib/exemption-procedure";

type State = { error: string | null };
const KEYS = ["authorisationNumber", "authorisationDate", "dutyCurrency", "dutyAssessed", "dutyExempted", "deliveredTo", "deliveredAt", "receivedBy"] as const;

export async function saveExemptionRecordAction(jobId: string, _prev: State, fd: FormData): Promise<State> {
  const user = await requireJobAccess(jobId, "jobs.manage");
  const job = await prisma.job.findUniqueOrThrow({ where: { id: jobId }, select: { jobNumber: true, status: true, details: true, service: { select: { code: true } } } });
  if (!isExemptionService(job.service.code)) return { error: "This job is not a duty / tax exemption." };
  if (job.status === "CLOSED" || job.status === "CANCELLED") return { error: `The job is ${job.status.toLowerCase()}.` };
  const t = (k: string, max = 120) => String(fd.get(k) ?? "").trim().slice(0, max) || null;
  const n = (k: string) => {
    const v = String(fd.get(k) ?? "").trim();
    return v === "" ? null : Number(v);
  };
  const rec: ExemptionRecord = {
    authorisationNumber: t("authorisationNumber"),
    authorisationDate: t("authorisationDate", 10),
    dutyCurrency: (t("dutyCurrency", 3) ?? "USD").toUpperCase(),
    dutyAssessed: n("dutyAssessed"),
    dutyExempted: n("dutyExempted"),
    deliveredTo: t("deliveredTo"),
    deliveredAt: t("deliveredAt", 10),
    receivedBy: t("receivedBy"),
  };
  const bad = checkExemptionRecord(rec);
  if (bad) return { error: bad };
  const d = detailsOf(job.details);
  const before = Object.fromEntries(KEYS.map((k) => [k, d[k] ?? null]));
  if (JSON.stringify(before) === JSON.stringify(rec)) return { error: "Nothing changed." };
  await prisma.$transaction(async (tx) => {
    await tx.job.update({ where: { id: jobId }, data: { details: { ...d, ...rec } as Prisma.InputJsonValue } });
    await audit(tx, user, {
      action: "EXEMPTION_RECORD_UPDATED",
      module: "Jobs",
      entityType: "Job",
      entityId: jobId,
      reference: job.jobNumber,
      jobId,
      message: `${job.jobNumber}: exemption record updated${rec.authorisationNumber ? ` (authorisation ${rec.authorisationNumber})` : ""}${rec.deliveredTo ? `; delivered to ${rec.deliveredTo.toLowerCase()} on ${rec.deliveredAt}, received by ${rec.receivedBy}` : ""}.`,
      before: before as Prisma.InputJsonValue,
      after: rec as unknown as Prisma.InputJsonValue,
    });
  });
  revalidatePath(`/jobs/${jobId}`);
  return { error: null };
}
