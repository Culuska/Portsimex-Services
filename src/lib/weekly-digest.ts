// Weekly "how your jobs are going" email to every manager and officer: their
// own jobs, what is waiting for them, and (for managers) the team picture.
// Sent once a week by the scheduler (src/app/api/cron/weekly-digest); the
// Super Admin can send themselves a test from Settings.
import { prisma } from "@/lib/prisma";
import { grantFor, hasPermission } from "@/lib/permission-catalog";
import { jobScopeWhere, type CurrentUser } from "@/lib/session";
import { myWork } from "@/lib/dashboard/my-work";
import { slaState } from "@/lib/job-rules";
import { formatDate } from "@/lib/format";
import { emailConfigured, sendEmail } from "@/lib/email";
import { digestSubject, digestText, type DigestFacts } from "@/lib/weekly-digest-rules";

const ACTIVE = ["OPEN", "IN_PROGRESS", "WAITING"] as const;
const DAY = 86_400_000;

const userSelect = {
  id: true,
  name: true,
  email: true,
  role: true,
  ministryId: true,
  vendorClientId: true,
  jobTitle: true,
  mustChangePassword: true,
  mfaEnabledAt: true,
  accessProfile: { select: { name: true, permissions: true, jobCategories: true, assignedJobsOnly: true, approvalLimit: true } },
} as const;

type UserRow = NonNullable<Awaited<ReturnType<typeof loadUser>>>;
function loadUser(id: string) {
  return prisma.user.findUnique({ where: { id }, select: userSelect });
}
function asCurrentUser(u: UserRow): CurrentUser {
  const p = u.accessProfile;
  return {
    id: u.id,
    name: u.name,
    email: u.email,
    role: u.role,
    ministryId: u.ministryId,
    vendorClientId: u.vendorClientId,
    grant: grantFor(u.role, p ? { permissions: p.permissions, jobCategories: p.jobCategories, assignedJobsOnly: p.assignedJobsOnly, approvalLimit: p.approvalLimit === null ? null : Number(p.approvalLimit) } : null),
    profileName: u.jobTitle?.trim() || p?.name || null,
    mustChangePassword: u.mustChangePassword,
    mfaEnabled: !!u.mfaEnabledAt,
  };
}

/** The figures for one person's weekly email. */
export async function digestFacts(me: CurrentUser, now = new Date()): Promise<DigestFacts> {
  const scope = jobScopeWhere(me);
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const weekEnd = new Date(today.getTime() + 7 * DAY);
  const [mine, waitingFinance, doneWeek, work] = await Promise.all([
    prisma.job.findMany({ where: { ...scope, responsibleId: me.id, status: { in: [...ACTIVE] }, archivedAt: null }, select: { status: true, dueDate: true, completedAt: true } }),
    prisma.job.count({ where: { ...scope, responsibleId: me.id, status: "COMPLETED", financeStatus: { in: ["NOT_SUBMITTED", "RETURNED", "PENDING_REVIEW", "UNDER_REVIEW"] } } }),
    prisma.job.count({ where: { ...scope, responsibleId: me.id, completedAt: { gte: new Date(today.getTime() - 7 * DAY) } } }),
    myWork(me),
  ]);
  const team = hasPermission(me.grant, "jobs.supervise")
    ? await (async () => {
        const active = await prisma.job.findMany({ where: { ...scope, status: { in: [...ACTIVE] }, archivedAt: null }, select: { status: true, dueDate: true, completedAt: true, responsibleId: true } });
        const [notSent, toApprove] = await Promise.all([
          prisma.job.count({ where: { ...scope, status: "COMPLETED", financeStatus: { in: ["NOT_SUBMITTED", "RETURNED"] } } }),
          prisma.expenseRequest.count({ where: { status: "SUBMITTED", requestedById: { not: me.id } } }),
        ]);
        return { inProgress: active.length, overdue: active.filter((j) => slaState(j, now) === "OVERDUE").length, unassigned: active.filter((j) => !j.responsibleId).length, notSent, toApprove };
      })()
    : null;
  return {
    name: me.name.split(" ")[0],
    weekOf: formatDate(today),
    inProgress: mine.length,
    overdue: mine.filter((j) => slaState(j, now) === "OVERDUE").length,
    dueThisWeek: mine.filter((j) => j.dueDate && j.dueDate >= today && j.dueDate < weekEnd).length,
    waitingFinance,
    doneWeek,
    todo: work.slice(0, 10).map((w) => ({ what: w.what, ref: w.ref, customer: w.customer, due: w.due ? formatDate(w.due) : null, state: w.state })),
    todoTotal: work.length,
    team,
  };
}

/** Send one person their weekly email; false when there is nothing to say or email isn't set up. */
export async function sendDigestTo(userId: string, baseUrl: string, opts: { evenIfEmpty?: boolean } = {}): Promise<"sent" | "empty" | "failed" | "no-email"> {
  if (!emailConfigured()) return "no-email";
  const u = await loadUser(userId);
  if (!u) return "failed";
  const facts = await digestFacts(asCurrentUser(u));
  const empty = facts.inProgress + facts.waitingFinance + facts.todoTotal === 0 && !(facts.team && facts.team.inProgress + facts.team.notSent + facts.team.toApprove > 0);
  if (empty && !opts.evenIfEmpty) return "empty";
  const ok = await sendEmail(u.email, digestSubject(facts), digestText(facts, baseUrl));
  return ok ? "sent" : "failed";
}

/** The weekly run: once per week (claimed in the database), every active manager and officer. */
export async function runWeeklyDigest(baseUrl: string, now = new Date()) {
  if (!emailConfigured()) return { sent: 0, skipped: 0, failed: 0, note: "Email isn't set up (RESEND_API_KEY / EMAIL_FROM)." };
  const monday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - ((now.getDay() + 6) % 7));
  const key = `DIGEST-${monday.toISOString().slice(0, 10)}`;
  const claimed = await prisma.$queryRaw<{ key: string }[]>`
    INSERT INTO "document_counters" ("key", "value") VALUES (${key}, 1)
    ON CONFLICT ("key") DO NOTHING
    RETURNING "key"`;
  if (claimed.length === 0) return { sent: 0, skipped: 0, failed: 0, note: "Already sent this week." };
  const staff = await prisma.user.findMany({ where: { active: true, role: { in: ["ADMIN", "SUPERVISOR", "STAFF"] } }, select: { id: true } });
  let sent = 0;
  let skipped = 0;
  let failed = 0;
  for (const s of staff) {
    const r = await sendDigestTo(s.id, baseUrl);
    if (r === "sent") sent++;
    else if (r === "empty") skipped++;
    else failed++;
  }
  await prisma.auditLog.create({
    data: { action: "WEEKLY_DIGEST_SENT", module: "Security", entityType: "AppSettings", entityId: "default", actorName: "Weekly email", message: `Weekly job summary emailed to ${sent} people (${skipped} with nothing waiting, ${failed} failed).` },
  });
  return { sent, skipped, failed, note: null };
}
