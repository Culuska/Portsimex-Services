"use server";

// The guided "New work" form: one screen that records the customer's
// request and -- for a manager -- opens the job(s) straight away, with the
// Airport / Seaport procedure and a linked duty exemption if asked for.

import { z } from "zod";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import type { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { requirePermission } from "@/lib/session";
import { hasPermission } from "@/lib/permission-catalog";
import { audit } from "@/lib/audit";
import { nextServiceRequestNumber } from "@/lib/numbering";
import { customerBlock, openJobsForRequest } from "@/lib/requests";
import { applyFreightRoute } from "@/lib/workflow";
import { FREIGHT_MODE_LABELS, freightKindOf, type FreightMode } from "@/lib/freight-procedures";
import { canHaveLinkedExemption, isExemptionService } from "@/lib/exemption-procedure";

type State = { error: string | null };

const schema = z.object({
  clientId: z.string().min(1, "Choose the customer"),
  serviceId: z.string().min(1, "Choose what the customer needs"),
  mode: z.enum(["", "AIR", "SEA"]),
  exemption: z.boolean(),
  description: z.string().trim().min(3, "Describe the work in a few words"),
  requiredBy: z.string(),
  responsibleId: z.string(),
  urgent: z.boolean(),
});

export async function createWorkAction(_prev: State, formData: FormData): Promise<State> {
  const user = await requirePermission("requests.manage");
  const parsed = schema.safeParse({
    clientId: formData.get("clientId") ?? "",
    serviceId: formData.get("serviceId") ?? "",
    mode: formData.get("mode") ?? "",
    exemption: formData.get("exemption") === "on",
    description: formData.get("description") ?? "",
    requiredBy: formData.get("requiredBy") ?? "",
    responsibleId: formData.get("responsibleId") ?? "",
    urgent: formData.get("urgent") === "on",
  });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Invalid input" };
  const d = parsed.data;

  const [client, service] = await Promise.all([
    prisma.client.findUnique({ where: { id: d.clientId }, select: { id: true, name: true } }),
    prisma.serviceDefinition.findUnique({ where: { id: d.serviceId } }),
  ]);
  if (!client) return { error: "Customer not found." };
  const blocked = await customerBlock(prisma, client.id);
  if (blocked) return { error: blocked };
  if (!service?.active) return { error: "That service is no longer offered." };
  const kind = freightKindOf(service.code);
  if (kind && !d.mode) return { error: "Choose Airport or Seaport -- it decides the steps and documents." };
  const mode = kind && d.mode ? (d.mode as FreightMode) : null;
  const wantsExemption = d.exemption && canHaveLinkedExemption(service.category) && !isExemptionService(service.code);
  const exemption = wantsExemption ? await prisma.serviceDefinition.findFirst({ where: { code: "TAX_EXEMPTION", active: true } }) : null;
  if (wantsExemption && !exemption) return { error: "The Tax Exemption service is switched off in the service catalog." };
  const requiredBy = d.requiredBy ? new Date(d.requiredBy) : null;
  if (requiredBy && Number.isNaN(requiredBy.getTime())) return { error: "The due date isn't a valid date." };

  const approveNow = hasPermission(user.grant, "requests.approve");
  const description = mode && !approveNow ? `${d.description}\n\nRoute: ${FREIGHT_MODE_LABELS[mode]}` : d.description;

  const result = await prisma.$transaction(async (tx) => {
    const requestNumber = await nextServiceRequestNumber(tx);
    const sr = await tx.serviceRequest.create({
      data: {
        requestNumber,
        clientId: client.id,
        description,
        priority: d.urgent ? "URGENT" : "NORMAL",
        requiredBy,
        assignedToId: d.responsibleId || null,
        status: approveNow ? "APPROVED" : "SUBMITTED",
        createdById: user.id,
        lines: { create: [{ serviceId: service.id }, ...(exemption ? [{ serviceId: exemption.id }] : [])] },
      },
    });
    await audit(tx, user, {
      action: "SERVICE_REQUEST_CREATED",
      module: "Service Requests",
      entityType: "ServiceRequest",
      entityId: sr.id,
      reference: requestNumber,
      message: `New work for ${client.name}: ${service.name}${exemption ? " + duty exemption" : ""}${mode ? ` (${FREIGHT_MODE_LABELS[mode]})` : ""}${approveNow ? " -- job opened" : " -- waiting for a manager"}.`,
    });
    if (!approveNow) return { srId: sr.id, jobId: null as string | null };

    const jobs = await openJobsForRequest(tx, user, sr.id);
    const main = jobs.find((j) => j.serviceId === service.id) ?? jobs[0];
    if (main && mode && kind) {
      const full = await tx.job.findUniqueOrThrow({ where: { id: main.id }, include: { stages: true, documents: true, tasks: true, service: true } });
      await applyFreightRoute(tx, full, kind, mode, new Date());
      await audit(tx, user, {
        action: "JOB_ROUTE_SET",
        module: "Jobs",
        entityType: "Job",
        entityId: main.id,
        reference: main.jobNumber,
        jobId: main.id,
        message: `${main.jobNumber}: set to the ${FREIGHT_MODE_LABELS[mode]} procedure when the work was opened.`,
        after: { mode } as Prisma.InputJsonValue,
      });
    }
    return { srId: sr.id, jobId: main?.id ?? null };
  });

  revalidatePath("/jobs");
  revalidatePath("/service-requests");
  revalidatePath("/");
  redirect(result.jobId ? `/jobs/${result.jobId}?new=1` : `/service-requests/${result.srId}?sent=1`);
}
