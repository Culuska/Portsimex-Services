"use server";

// A job's budget: set or changed by a manager who supervises jobs. Every
// change is in History with the old and new amount.
import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/prisma";
import { requireJobAccess } from "@/lib/session";
import { audit } from "@/lib/audit";
import { refreshBudgetAlert } from "@/lib/budget";

type State = { error: string | null };

export async function setJobBudgetAction(jobId: string, _prev: State, fd: FormData): Promise<State> {
  const user = await requireJobAccess(jobId, "jobs.supervise");
  const job = await prisma.job.findUniqueOrThrow({ where: { id: jobId }, select: { jobNumber: true, status: true, budgetAmount: true } });
  if (job.status === "CLOSED" || job.status === "CANCELLED") return { error: `The job is ${job.status.toLowerCase()}.` };
  const raw = String(fd.get("budgetAmount") ?? "").trim();
  const amount = raw === "" ? null : Number(raw);
  if (amount !== null && (!Number.isFinite(amount) || amount < 0 || amount > 100_000_000)) return { error: "Enter the budget as an amount (or leave it empty to remove it)." };
  const reason = String(fd.get("reason") ?? "").trim().slice(0, 500);
  const before = job.budgetAmount === null ? null : Number(job.budgetAmount);
  if (before === amount) return { error: "The budget is already that amount." };
  if (before !== null && reason.length < 3) return { error: "Say why the budget changes." };

  await prisma.$transaction(async (tx) => {
    await tx.job.update({ where: { id: jobId }, data: { budgetAmount: amount, budgetSetById: user.id, budgetSetAt: new Date() } });
    await audit(tx, user, {
      action: before === null ? "BUDGET_SET" : amount === null ? "BUDGET_REMOVED" : "BUDGET_CHANGED",
      module: "Jobs",
      entityType: "Job",
      entityId: jobId,
      reference: job.jobNumber,
      jobId,
      message:
        before === null
          ? `${job.jobNumber}: budget set to ${amount!.toFixed(2)}${reason ? ` -- ${reason}` : ""}.`
          : amount === null
            ? `${job.jobNumber}: budget of ${before.toFixed(2)} removed -- ${reason}.`
            : `${job.jobNumber}: budget changed from ${before.toFixed(2)} to ${amount.toFixed(2)} -- ${reason}.`,
      before: { budgetAmount: before },
      after: { budgetAmount: amount },
    });
    await refreshBudgetAlert(tx, jobId, user);
  });
  revalidatePath(`/jobs/${jobId}`);
  return { error: null };
}
