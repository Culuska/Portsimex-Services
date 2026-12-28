"use server";

// The guided "New work" form: one screen that records the customer's
// request and -- for a manager -- opens the job(s) straight away, with the
// Airport / Seaport procedure and a linked duty exemption if asked for.

import { assignmentError } from "@/lib/job-assign";
import { z } from "zod";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import type { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { requirePermission } from "@/lib/session";
import { hasPermission } from "@/lib/permission-catalog";
import { audit } from "@/lib/audit";
import { nextServiceRequestNumber } from "@/lib/numbering";
import { customerBlock, notifyRequestWaiting, openJobsForRequest } from "@/lib/requests";
import { applyFreightRoute } from "@/lib/workflow";
import { FREIGHT_MODE_LABELS, freightKindOf, type FreightMode } from "@/lib/freight-procedures";
import { canHaveLinkedExemption, isExemptionService } from "@/lib/exemption-procedure";
import { serviceForm } from "@/lib/service-forms";
import { parseServiceForm, readFormData } from "@/lib/service-forms/engine";
import { applyOrderToNewJob, optionLists, saveRequestOrder, type OrderPayload } from "@/lib/service-forms/server";
import { isFreightMode } from "@/lib/freight-procedures";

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
  if (d.responsibleId) {
    const cannot = await assignmentError(d.responsibleId, service.category);
    if (cannot) return { error: cannot };
  }
  // Service-specific order form (Import, Export, MEV ...): parsed and checked
  // by the shared engine; hidden fields are dropped there.
  const form = serviceForm(service.formKey);
  let order: OrderPayload | null = null;
  if (form) {
    const { input, rows } = readFormData(form, formData, Math.min(Number(formData.get("lineCount") ?? 0) || 0, 200));
    const parsedForm = parseServiceForm(form, input, rows, await optionLists());
    if (parsedForm.errors.length) return { error: parsedForm.errors.slice(0, 4).join(" ") };
    order = { details: parsedForm.details, lines: parsedForm.lines };
  }
  const kind = freightKindOf(service.code);
  if (kind && !form && !d.mode) return { error: "Choose Airport or Seaport -- it decides the steps and documents." };
  const formMode = order && isFreightMode(order.details.mode) ? order.details.mode : null;
  const mode = form ? formMode : kind && d.mode ? (d.mode as FreightMode) : null;
  const wantsExemption = (form ? order?.details.dutyExemption === "yes" : d.exemption) && canHaveLinkedExemption(service.category) && !isExemptionService(service.code);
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
        // An officer who only sees their own jobs is responsible for work they
        // order themselves, unless they picked someone else.
        assignedToId: d.responsibleId || (user.grant.assignedJobsOnly ? user.id : null),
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
    if (!approveNow) {
      await notifyRequestWaiting(tx, user, requestNumber, `${client.name}: ${service.name}`);
      // Kept on the request until a manager approves and the job opens.
      if (order) {
        const line = await tx.serviceRequestLine.findFirstOrThrow({ where: { serviceRequestId: sr.id, serviceId: service.id } });
        await saveRequestOrder(tx, line.id, order);
      }
      return { srId: sr.id, jobId: null as string | null };
    }

    const jobs = await openJobsForRequest(tx, user, sr.id);
    const main = jobs.find((j) => j.serviceId === service.id) ?? jobs[0];
    if (main && order) {
      // A manager's order goes straight onto the job (with the Sea / Air procedure).
      await applyOrderToNewJob(tx, main.id, order, user.id);
    } else if (main && mode && kind) {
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
