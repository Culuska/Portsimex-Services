// Who can be put in charge of a job: staff whose access covers the job's
// service category (a Logistics Officer can't take a Top-up job they'd
// never be able to open).
import type { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { canHandleCategory, grantFor } from "@/lib/permission-catalog";

type Db = Prisma.TransactionClient | typeof prisma;

const staffSelect = {
  id: true,
  name: true,
  role: true,
  accessProfile: { select: { permissions: true, jobCategories: true, assignedJobsOnly: true } },
} as const;

/** Active staff who can work on jobs of this category, by name. */
export async function staffForCategory(category: string, db: Db = prisma) {
  const users = await db.user.findMany({ where: { active: true, role: { in: ["ADMIN", "SUPERVISOR", "STAFF"] } }, orderBy: { name: "asc" }, select: staffSelect });
  return users.filter((u) => canHandleCategory(grantFor(u.role, u.accessProfile ? { ...u.accessProfile, approvalLimit: null } : null), category)).map((u) => ({ id: u.id, name: u.name }));
}

/** An error message when this person can't take a job of this category; null when they can. */
export async function assignmentError(userId: string, category: string, db: Db = prisma): Promise<string | null> {
  const u = await db.user.findUnique({ where: { id: userId }, select: { ...staffSelect, active: true } });
  if (!u || !u.active) return "That person is not an active user.";
  if (!canHandleCategory(grantFor(u.role, u.accessProfile ? { ...u.accessProfile, approvalLimit: null } : null), category)) return `${u.name} can't work on this type of job -- their access doesn't cover it. Choose someone else, or change their access in Users.`;
  return null;
}
