// Opening the jobs of an approved service request -- shared by the request
// page and the guided "New work" form.
import { prisma } from "@/lib/prisma";
import { canHaveLinkedExemption, isExemptionService, linkedExemptionNumber } from "@/lib/exemption-procedure";
import { createJob, syncServiceRequestStatus } from "@/lib/jobs";
import { applyOrderToNewJob, readRequestOrder } from "@/lib/service-forms/server";
import { notify, usersWithPermission } from "@/lib/handover";

type Tx = Parameters<Parameters<typeof prisma.$transaction>[0]>[0];

export async function openJobsForRequest(tx: Tx, user: { id: string; name?: string | null }, srId: string, lineId?: string) {
  const sr = await tx.serviceRequest.findUniqueOrThrow({
    where: { id: srId },
    include: { lines: { include: { job: true, service: true } } },
  });
  // Operations first, so an exemption on the same request can take the
  // cargo operation's number (JOB-LOG-2026-0004 -> JOB-LOG-2026-0004-EX).
  const lines = sr.lines
    .filter((l) => !l.job && (!lineId || l.id === lineId))
    .sort((a, b) => Number(isExemptionService(a.service.code)) - Number(isExemptionService(b.service.code)));
  const count = sr.lines.length;
  const operations = sr.lines.filter((l) => l.job && canHaveLinkedExemption(l.service.category)).map((l) => l.job!);
  const created: Awaited<ReturnType<typeof createJob>>[] = [];
  for (const line of lines) {
    const parent = isExemptionService(line.service.code) ? operations[0] : undefined;
    let link: { jobNumber: string; details: Record<string, unknown> } | undefined;
    if (parent) {
      const taken = new Set((await tx.job.findMany({ where: { jobNumber: { startsWith: `${parent.jobNumber}-EX` } }, select: { jobNumber: true } })).map((j) => j.jobNumber));
      link = { jobNumber: linkedExemptionNumber(parent.jobNumber, taken), details: { linkedJobId: parent.id } };
    }
    const job = await createJob(tx, user, {
      ...(link ?? {}),
      clientId: sr.clientId,
      serviceId: line.serviceId,
      description: [sr.description, line.notes].filter(Boolean).join("\n\n"),
      priority: sr.priority,
      responsibleId: sr.assignedToId,
      requiredBy: sr.requiredBy,
      serviceRequestId: sr.id,
      requestLineId: line.id,
      // Estimates belong to the request as a whole; only carry them onto a
      // job when the request is for a single service.
      estimatedRevenue: count === 1 && sr.estimatedRevenue ? Number(sr.estimatedRevenue) : null,
      estimatedCost: count === 1 && sr.estimatedCost ? Number(sr.estimatedCost) : null,
    });
    created.push(job);
    // Order details typed on the request (service-specific form).
    const order = line.service.formKey ? await readRequestOrder(tx, line.id) : null;
    if (order) await applyOrderToNewJob(tx, job.id, order, user.id);
    if (canHaveLinkedExemption(line.service.category)) operations.push(job);
  }
  await syncServiceRequestStatus(tx, sr.id);
  // Tell the people waiting on it: the officer who will do the work, and
  // whoever sent the request for approval (unless they opened it themselves).
  if (created.length > 0) {
    const numbers = created.map((j) => j.jobNumber).join(", ");
    if (sr.assignedToId && sr.assignedToId !== user.id) {
      await notify(tx, [sr.assignedToId], created[0].id, `${sr.requestNumber} is approved -- ${numbers} is open and you are responsible.`);
    }
    if (sr.createdById && sr.createdById !== user.id && sr.createdById !== sr.assignedToId) {
      await notify(tx, [sr.createdById], created[0].id, `${sr.requestNumber}, which you sent, is approved -- ${numbers} is open.`);
    }
  }
  return created;
}

/** A request waits for a manager: tell everyone who can approve it. */
export async function notifyRequestWaiting(tx: Tx, user: { id: string; name?: string | null }, requestNumber: string, what: string) {
  const approvers = (await usersWithPermission("requests.approve", tx)).filter((id) => id !== user.id);
  await notify(tx, approvers, null, `${user.name ?? "A staff member"} sent ${requestNumber} (${what}) -- review and approve it.`);
}


/** Why no new work may be opened for this customer, or null. */
export async function customerBlock(db: Tx | typeof prisma, clientId: string): Promise<string | null> {
  const c = await db.client.findUnique({ where: { id: clientId }, select: { name: true, status: true, statusReason: true } });
  if (!c) return "Customer not found.";
  if (c.status === "SUSPENDED") return `${c.name} is suspended${c.statusReason ? ` (${c.statusReason})` : ""}. A manager must reactivate them before new work.`;
  return null;
}
