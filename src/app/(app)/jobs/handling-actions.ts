"use server";

// Airport (ARIMAS) or seaport (ALPERAK) handling details for a freight job:
// one record per job and route, saved from the job page.

import { z } from "zod";
import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/prisma";
import { requireJobAccess } from "@/lib/session";
import { audit } from "@/lib/audit";

type State = { error: string | null };

const text = (max = 200) => z.string().trim().max(max);
const schema = z.object({
  kind: z.enum(["AIRPORT", "SEAPORT"]),
  vendorId: z.string(),
  reference: text(80),
  transportDocNo: text(80),
  carrier: text(120),
  vesselOrFlight: text(120),
  containerNumbers: text(400),
  containerType: text(40),
  packages: z.union([z.literal(""), z.coerce.number().int().min(0).max(1_000_000)]),
  weightKg: z.union([z.literal(""), z.coerce.number().min(0).max(100_000_000)]),
  cargoDescription: text(1000),
  arrivalDate: z.string(),
  releaseStatus: z.enum(["AWAITING_ARRIVAL", "ARRIVED", "CHARGES_PAID", "RELEASED", "ON_HOLD"]),
  notes: text(2000),
});

export async function saveHandlingAction(jobId: string, _prev: State, formData: FormData): Promise<State> {
  const user = await requireJobAccess(jobId, "jobs.manage");
  const raw = Object.fromEntries(["kind", "vendorId", "reference", "transportDocNo", "carrier", "vesselOrFlight", "containerNumbers", "containerType", "packages", "weightKg", "cargoDescription", "arrivalDate", "releaseStatus", "notes"].map((k) => [k, String(formData.get(k) ?? "")]));
  const parsed = schema.safeParse(raw);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Invalid input" };
  const d = parsed.data;
  const job = await prisma.job.findUniqueOrThrow({ where: { id: jobId }, select: { jobNumber: true, status: true } });
  if (job.status === "CLOSED" || job.status === "CANCELLED") return { error: `The job is ${job.status.toLowerCase()}.` };
  const arrival = d.arrivalDate ? new Date(d.arrivalDate) : null;
  if (arrival && Number.isNaN(arrival.getTime())) return { error: "The arrival date isn't valid." };

  const existing = await prisma.handlingRecord.findUnique({ where: { jobId_kind: { jobId, kind: d.kind } } });
  const data = {
    vendorId: d.vendorId || null,
    reference: d.reference || null,
    transportDocNo: d.transportDocNo || null,
    carrier: d.carrier || null,
    vesselOrFlight: d.vesselOrFlight || null,
    containerNumbers: d.containerNumbers || null,
    containerType: d.containerType || null,
    packages: d.packages === "" ? null : d.packages,
    weightKg: d.weightKg === "" ? null : d.weightKg,
    cargoDescription: d.cargoDescription || null,
    arrivalDate: arrival,
    releaseStatus: d.releaseStatus,
    releasedAt: d.releaseStatus === "RELEASED" ? (existing?.releasedAt ?? new Date()) : null,
    notes: d.notes || null,
  };
  await prisma.$transaction(async (tx) => {
    await tx.handlingRecord.upsert({ where: { jobId_kind: { jobId, kind: d.kind } }, create: { jobId, kind: d.kind, ...data }, update: data });
    await audit(tx, user, {
      action: existing ? "HANDLING_UPDATED" : "HANDLING_RECORDED",
      module: "Jobs",
      entityType: "Job",
      entityId: jobId,
      reference: job.jobNumber,
      jobId,
      before: existing ? { releaseStatus: existing.releaseStatus, transportDocNo: existing.transportDocNo } : undefined,
      after: { releaseStatus: d.releaseStatus, transportDocNo: d.transportDocNo || null },
      message: `${job.jobNumber}: ${d.kind === "AIRPORT" ? "airport" : "seaport"} handling ${existing ? "updated" : "recorded"} -- ${d.releaseStatus.replace(/_/g, " ").toLowerCase()}.`,
    });
  });
  revalidatePath(`/jobs/${jobId}`);
  return { error: null };
}
