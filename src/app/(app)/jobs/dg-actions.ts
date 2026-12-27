"use server";

// Dangerous goods review: before work starts on a shipment with dangerous
// goods, a manager who supervises jobs records how they will be handled.
import { revalidatePath } from "next/cache";
import type { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { requireJobAccess } from "@/lib/session";
import { audit } from "@/lib/audit";
import { detailsOf } from "@/lib/jobs";
import { dgPending } from "@/lib/shipment-direction";

type State = { error: string | null };

export async function reviewDangerousGoodsAction(jobId: string, _prev: State, fd: FormData): Promise<State> {
  const user = await requireJobAccess(jobId, "jobs.supervise");
  const job = await prisma.job.findUniqueOrThrow({ where: { id: jobId }, select: { jobNumber: true, details: true } });
  const d = detailsOf(job.details);
  if (!dgPending(d)) return { error: "There is nothing to review -- reload the page." };
  const note = String(fd.get("note") ?? "").trim().slice(0, 1000);
  if (note.length < 5) return { error: "Write how the dangerous goods will be handled (permits, packing, segregation, carrier acceptance)." };
  const review = { dgReviewedAt: new Date().toISOString(), dgReviewedById: user.id, dgReviewedBy: user.name, dgReviewNote: note };
  await prisma.$transaction(async (tx) => {
    await tx.job.update({ where: { id: jobId }, data: { details: { ...d, ...review } as Prisma.InputJsonValue } });
    await audit(tx, user, {
      action: "DANGEROUS_GOODS_REVIEWED",
      module: "Jobs",
      entityType: "Job",
      entityId: jobId,
      reference: job.jobNumber,
      jobId,
      message: `${job.jobNumber}: dangerous goods (${String(d.unNumber ?? "")} ${String(d.dgClass ?? "")}) reviewed -- ${note}.`,
    });
  });
  revalidatePath(`/jobs/${jobId}`);
  return { error: null };
}
