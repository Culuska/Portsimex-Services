"use server";

// Customer portal actions. Every record is looked up together with the
// customer's own company, so another customer's record is simply not found.
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { requireCustomer } from "@/lib/session";
import { audit } from "@/lib/audit";
import { nextServiceRequestNumber } from "@/lib/numbering";
import { customerBlock } from "@/lib/requests";
import { notify, usersWithPermission } from "@/lib/handover";

type State = { error: string | null };

export async function submitPortalRequestAction(_prev: State, fd: FormData): Promise<State> {
  const me = await requireCustomer();
  const blocked = await customerBlock(prisma, me.clientId);
  if (blocked) return { error: "Your account can't send new requests right now -- please contact Portsimex." };
  const serviceIds = [...new Set(fd.getAll("serviceIds").map(String))].slice(0, 10);
  if (serviceIds.length === 0) return { error: "Choose at least one service." };
  const services = await prisma.serviceDefinition.findMany({ where: { id: { in: serviceIds }, active: true } });
  if (services.length !== serviceIds.length) return { error: "One of the chosen services is no longer offered." };
  const description = String(fd.get("description") ?? "").trim().slice(0, 4000);
  if (description.length < 10) return { error: "Describe what you need (at least a sentence)." };
  const requiredRaw = String(fd.get("requiredBy") ?? "").trim();
  const requiredBy = /^\d{4}-\d{2}-\d{2}$/.test(requiredRaw) ? new Date(`${requiredRaw}T00:00:00Z`) : null;
  const sr = await prisma.$transaction(async (tx) => {
    const requestNumber = await nextServiceRequestNumber(tx);
    const created = await tx.serviceRequest.create({
      data: {
        requestNumber,
        clientId: me.clientId,
        description,
        requestedByName: me.name,
        requiredBy,
        status: "SUBMITTED",
        createdById: me.id,
        lines: { create: services.map((s) => ({ serviceId: s.id })) },
      },
      include: { client: { select: { name: true } } },
    });
    await audit(tx, me, {
      action: "SERVICE_REQUEST_CREATED",
      module: "Service Requests",
      entityType: "ServiceRequest",
      entityId: created.id,
      reference: requestNumber,
      message: `${created.client.name} sent ${requestNumber} from the customer portal: ${services.map((s) => s.name).join(", ")}.`,
    });
    await notify(tx, await usersWithPermission("requests.approve", tx), null, `${created.client.name} sent a new request from the portal: ${requestNumber} (${services.map((s) => s.name).join(", ")}).`);
    return created;
  });
  revalidatePath("/portal/requests");
  redirect(`/portal/requests?sent=${sr.requestNumber}`);
}

async function ownSentQuote(id: string, clientId: string) {
  const q = await prisma.quote.findFirst({ where: { id, clientId }, include: { client: { select: { name: true } } } });
  if (!q) return { error: "Quotation not found." } as const;
  if (q.status !== "SENT") return { error: `This quotation is ${q.status.toLowerCase()} -- it can't be answered now.` } as const;
  if (q.expiryDate && q.expiryDate < new Date(new Date().toISOString().slice(0, 10))) return { error: "This quotation has expired -- please ask Portsimex for a new one." } as const;
  return { q } as const;
}

export async function acceptPortalQuoteAction(id: string): Promise<State> {
  const me = await requireCustomer();
  const r = await ownSentQuote(id, me.clientId);
  if ("error" in r) return { error: r.error ?? "Quotation not found." };
  const note = `Accepted online in the customer portal by ${me.name}`;
  const n = await prisma.quote.updateMany({ where: { id, clientId: me.clientId, status: "SENT" }, data: { status: "ACCEPTED", acceptedAt: new Date(), acceptedById: me.id, acceptanceNote: note } });
  if (n.count !== 1) return { error: "This quotation changed -- reload the page." };
  await audit(prisma, me, { action: "QUOTE_ACCEPTED", module: "Quotes", entityType: "Quote", entityId: id, reference: r.q.quoteNumber, message: `${r.q.quoteNumber} for ${r.q.client.name}: accepted by the customer (${me.name}) in the portal.`, before: { status: "SENT" }, after: { status: "ACCEPTED" } });
  await notify(prisma, [...(r.q.createdById ? [r.q.createdById] : []), ...(await usersWithPermission("requests.approve"))], null, `${r.q.client.name} accepted quotation ${r.q.quoteNumber} in the portal.`);
  revalidatePath(`/portal/quotes/${id}`);
  revalidatePath("/portal/quotes");
  return { error: null };
}

export async function declinePortalQuoteAction(id: string, _prev: State, fd: FormData): Promise<State> {
  const me = await requireCustomer();
  const r = await ownSentQuote(id, me.clientId);
  if ("error" in r) return { error: r.error ?? "Quotation not found." };
  const reason = String(fd.get("reason") ?? "").trim().slice(0, 500);
  if (reason.length < 3) return { error: "Tell us briefly why (it helps us quote better)." };
  const n = await prisma.quote.updateMany({ where: { id, clientId: me.clientId, status: "SENT" }, data: { status: "REJECTED", acceptanceNote: `Declined online by ${me.name}: ${reason}` } });
  if (n.count !== 1) return { error: "This quotation changed -- reload the page." };
  await audit(prisma, me, { action: "QUOTE_REJECTED", module: "Quotes", entityType: "Quote", entityId: id, reference: r.q.quoteNumber, message: `${r.q.quoteNumber} for ${r.q.client.name}: declined by the customer (${me.name}) -- ${reason}.`, before: { status: "SENT" }, after: { status: "REJECTED" } });
  await notify(prisma, [...(r.q.createdById ? [r.q.createdById] : []), ...(await usersWithPermission("requests.approve"))], null, `${r.q.client.name} declined quotation ${r.q.quoteNumber}: ${reason}`);
  revalidatePath(`/portal/quotes/${id}`);
  revalidatePath("/portal/quotes");
  return { error: null };
}
