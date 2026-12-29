"use server";

import { z } from "zod";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { nextInvoiceNumber } from "@/lib/numbering";
import { requirePermission, requireSuperAdmin } from "@/lib/session";
import { SERVICE_TYPES } from "@/lib/services";
import { audit } from "@/lib/audit";
import { hasPermission } from "@/lib/permission-catalog";
import { makerCheckerError } from "@/lib/maker-checker";
import { notify, notifyOnce, usersWithPermission } from "@/lib/handover";
import { isRateActive, pricingBlock, quoteMove, type QuoteMove, type QuoteStatus } from "@/lib/agreement-rules";

const shipmentTypes = ["IMPORT", "EXPORT", "TRANSSHIPMENT", "DOMESTIC", "CUSTOMS_CLEARANCE"] as const;

const lineItemSchema = z.object({
  description: z.string().min(1),
  quantity: z.coerce.number().positive(),
  unitPrice: z.coerce.number().nonnegative(),
  serviceType: z.enum(SERVICE_TYPES),
  purchaseRequestId: z.string().optional().or(z.literal("")),
  rateId: z.string().optional().or(z.literal("")),
  unit: z.string().max(40).optional().or(z.literal("")),
});

const quoteSchema = z.object({
  clientId: z.string().min(1, "Client is required"),
  type: z.enum(shipmentTypes),
  shipmentId: z.string().optional().or(z.literal("")),
  expiryDate: z.string().optional().or(z.literal("")),
  notes: z.string().optional().or(z.literal("")),
  paymentTerms: z.string().max(500).optional().or(z.literal("")),
  includedServices: z.string().max(2000).optional().or(z.literal("")),
  excludedServices: z.string().max(2000).optional().or(z.literal("")),
  items: z.array(lineItemSchema).min(1, "Add at least one line item"),
});

// nextval() on a Postgres sequence is atomic, so concurrent quote
// creation can never collide on the same number.
async function generateQuoteNumber() {
  const year = new Date().getFullYear();
  const [{ nextval }] = await prisma.$queryRaw<{ nextval: bigint }[]>`
    SELECT nextval('quote_number_seq') AS nextval
  `;
  return `QT-${year}-${String(nextval).padStart(4, "0")}`;
}

export async function createQuoteAction(
  _prevState: { error: string | null },
  formData: FormData,
): Promise<{ error: string | null }> {
  const user = await requirePermission("quotes.manage");

  const descriptions = formData.getAll("description[]") as string[];
  const quantities = formData.getAll("quantity[]") as string[];
  const unitPrices = formData.getAll("unitPrice[]") as string[];
  const serviceTypes = formData.getAll("serviceType[]") as string[];
  const purchaseRequestIds = formData.getAll("purchaseRequestId[]") as string[];
  const rateIds = formData.getAll("rateId[]") as string[];
  const units = formData.getAll("unit[]") as string[];

  const items = descriptions
    .map((description, i) => ({
      description,
      quantity: quantities[i],
      unitPrice: unitPrices[i],
      serviceType: serviceTypes[i],
      purchaseRequestId: purchaseRequestIds[i],
      rateId: rateIds[i],
      unit: units[i],
    }))
    .filter((item) => item.description.trim() !== "");

  const parsed = quoteSchema.safeParse({
    clientId: formData.get("clientId"),
    type: formData.get("type"),
    shipmentId: formData.get("shipmentId"),
    expiryDate: formData.get("expiryDate"),
    notes: formData.get("notes"),
    paymentTerms: formData.get("paymentTerms") ?? "",
    includedServices: formData.get("includedServices") ?? "",
    excludedServices: formData.get("excludedServices") ?? "",
    items,
  });

  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Invalid input" };
  }

  // Lines using an agreed rate: the rate must be this customer's and active;
  // its price is kept on the line so a discount can be seen and approved.
  const rateIdsUsed = parsed.data.items.map((i) => i.rateId).filter((x): x is string => !!x);
  const rates = await prisma.clientRate.findMany({ where: { id: { in: rateIdsUsed } } });
  for (const id of rateIdsUsed) {
    const r = rates.find((x) => x.id === id);
    if (!r || r.clientId !== parsed.data.clientId || !isRateActive(r)) return { error: "An agreed rate on this quotation is no longer active for this customer -- remove the line and add it again." };
  }
  const blocked = await prisma.client.findUnique({ where: { id: parsed.data.clientId }, select: { status: true } });
  if (blocked?.status === "SUSPENDED") return { error: "This customer is suspended -- no new quotations." };

  // Answering a customer request: same customer, still waiting, not quoted yet.
  const srId = String(formData.get("serviceRequestId") ?? "");
  if (srId) {
    const sr = await prisma.serviceRequest.findUnique({ where: { id: srId }, select: { clientId: true, quoteId: true, status: true } });
    if (!sr || sr.clientId !== parsed.data.clientId) return { error: "That request belongs to another customer." };
    if (sr.quoteId) return { error: "That request already has a quotation." };
    if (!["SUBMITTED", "REVIEWED"].includes(sr.status)) return { error: "That request has already been decided." };
  }

  const quoteNumber = await generateQuoteNumber();

  const quote = await prisma.quote.create({
    data: {
      quoteNumber,
      createdById: user.id,
      paymentTerms: parsed.data.paymentTerms || null,
      includedServices: parsed.data.includedServices || null,
      excludedServices: parsed.data.excludedServices || null,
      withExemption: formData.get("withExemption") === "on",
      clientId: parsed.data.clientId,
      type: parsed.data.type,
      shipmentId: parsed.data.shipmentId || null,
      expiryDate: parsed.data.expiryDate ? new Date(parsed.data.expiryDate) : null,
      notes: parsed.data.notes || null,
      items: {
        create: parsed.data.items.map((item) => ({
          description: item.description,
          quantity: item.quantity,
          unitPrice: item.unitPrice,
          serviceType: item.serviceType,
          purchaseRequestId: item.purchaseRequestId || null,
          unit: item.unit || null,
          rateId: item.rateId || null,
          agreedPrice: item.rateId ? rates.find((r) => r.id === item.rateId)!.price : null,
        })),
      },
    },
  });
  if (srId) {
    // Guarded: a second quotation started at the same time can't also take it.
    const linked = await prisma.serviceRequest.updateMany({ where: { id: srId, quoteId: null }, data: { quoteId: quote.id, status: "QUOTED" } });
    if (linked.count === 0) {
      await prisma.quote.delete({ where: { id: quote.id } });
      return { error: "That request already has a quotation." };
    }
  }
  await audit(prisma, user, {
    action: "QUOTE_CREATED",
    module: "Quotes",
    entityType: "Quote",
    entityId: quote.id,
    reference: quoteNumber,
    message: `${quoteNumber} drafted: ${parsed.data.items.length} line(s)${rateIdsUsed.length ? `, ${rateIdsUsed.length} from agreed rates` : ""}.`,
  });

  revalidatePath("/quotes");
  redirect(`/quotes/${quote.id}`);
}

type State = { error: string | null };

async function loadQuote(id: string) {
  return prisma.quote.findUniqueOrThrow({ where: { id }, include: { items: true, client: { select: { name: true } } } });
}

// Status changes are controlled: draft -> sent -> accepted / rejected /
// expired. Accepted quotations are locked. Prices below an agreed rate need
// Finance approval before the quotation is sent or accepted.
export async function quoteMoveAction(id: string, _prev: State, formData: FormData): Promise<State> {
  const user = await requirePermission("quotes.manage");
  const quote = await loadQuote(id);
  const move = String(formData.get("move") ?? "") as QuoteMove;
  if (!["send", "accept", "reject", "expire"].includes(move)) return { error: "Choose what happened." };
  const to = quoteMove(move, quote.status as QuoteStatus);
  if (!to) return { error: `This quotation is ${quote.status.toLowerCase()} -- that change isn't possible.` };
  const base = quote.items.filter((i) => !i.variationId);
  if (move === "send" || move === "accept") {
    const block = pricingBlock(base.map((i) => ({ description: i.description, unitPrice: Number(i.unitPrice), agreedPrice: i.agreedPrice === null ? null : Number(i.agreedPrice) })), !!quote.pricingApprovedAt);
    if (block) {
      const finance = (await usersWithPermission("payments.authorize")).filter((u) => u !== user.id);
      await notifyOnce(prisma, finance, null, `${quote.quoteNumber}: prices below the customer's agreed rate -- approve the pricing so it can be sent.`, `QP:${quote.id}`);
      return { error: `${block} Finance has been notified.` };
    }
  }
  const note = String(formData.get("note") ?? "").trim().slice(0, 500);
  if (move === "accept" && note.length < 3) return { error: "Say how the customer accepted (e.g. signed copy, email of 12 Jan)." };
  const n = await prisma.quote.updateMany({
    where: { id, status: quote.status },
    data: { status: to, ...(move === "send" ? { sentAt: new Date() } : {}), ...(move === "accept" ? { acceptedAt: new Date(), acceptedById: user.id, acceptanceNote: note } : {}) },
  });
  if (n.count !== 1) return { error: "Someone else just changed this quotation -- reload the page." };
  await audit(prisma, user, {
    action: `QUOTE_${to}`,
    module: "Quotes",
    entityType: "Quote",
    entityId: id,
    reference: quote.quoteNumber,
    message: `${quote.quoteNumber} for ${quote.client.name}: ${quote.status.toLowerCase()} -> ${to.toLowerCase()}${note ? ` (${note})` : ""}.`,
    before: { status: quote.status },
    after: { status: to },
  });
  revalidatePath(`/quotes/${id}`);
  revalidatePath("/quotes");
  return { error: null };
}

// Finance approves prices below the customer's agreed rate (a discount).
export async function approveQuotePricingAction(id: string, _prev: State, formData: FormData): Promise<State> {
  const user = await requirePermission("quotes.manage", "payments.authorize");
  if (!hasPermission(user.grant, "payments.authorize")) return { error: "Only Finance (someone who can authorize payments) approves discounts." };
  const quote = await loadQuote(id);
  if (quote.status !== "DRAFT" && quote.status !== "SENT") return { error: "Only a draft or sent quotation's pricing can be approved." };
  const self = makerCheckerError(user.id, quote.createdById, "approve");
  if (self) return { error: self };
  const note = String(formData.get("note") ?? "").trim().slice(0, 500);
  if (note.length < 3) return { error: "Give the reason for the discount." };
  await prisma.quote.update({ where: { id }, data: { pricingApprovedById: user.id, pricingApprovedAt: new Date(), pricingNote: note } });
  await audit(prisma, user, { action: "QUOTE_PRICING_APPROVED", module: "Quotes", entityType: "Quote", entityId: id, reference: quote.quoteNumber, message: `${quote.quoteNumber}: prices below the agreed rate approved -- ${note}.` });
  revalidatePath(`/quotes/${id}`);
  return { error: null };
}

// A change to an accepted quotation: lines with a reason, approved by another manager.
export async function addQuoteVariationAction(id: string, _prev: State, formData: FormData): Promise<State> {
  const user = await requirePermission("quotes.manage");
  const quote = await loadQuote(id);
  if (quote.status !== "ACCEPTED") return { error: "Variations are only for accepted quotations -- change a draft directly." };
  const reason = String(formData.get("reason") ?? "").trim().slice(0, 1000);
  if (reason.length < 3) return { error: "Give the reason for the variation." };
  const desc = formData.getAll("vDescription").map(String);
  const qty = formData.getAll("vQuantity").map(String);
  const price = formData.getAll("vUnitPrice").map(String);
  const lines = desc
    .map((d, i) => ({ description: d.trim().slice(0, 300), quantity: Number(qty[i] || 1), unitPrice: Number(price[i]) }))
    .filter((l) => l.description);
  if (lines.length === 0) return { error: "Add at least one line." };
  if (lines.some((l) => !(l.quantity > 0) || !Number.isFinite(l.unitPrice))) return { error: "Each line needs a quantity above zero and a price (negative for a reduction)." };
  await prisma.$transaction(async (tx) => {
    const last = await tx.quoteVariation.findFirst({ where: { quoteId: id }, orderBy: { number: "desc" }, select: { number: true } });
    const v = await tx.quoteVariation.create({
      data: { quoteId: id, number: (last?.number ?? 0) + 1, reason, createdById: user.id, items: { create: lines.map((l) => ({ ...l, quoteId: id })) } },
    });
    await audit(tx, user, {
      action: "QUOTE_VARIATION_RAISED",
      module: "Quotes",
      entityType: "Quote",
      entityId: id,
      reference: quote.quoteNumber,
      message: `${quote.quoteNumber} variation ${v.number}: ${lines.map((l) => `${l.description} ${l.quantity} x ${l.unitPrice.toFixed(2)}`).join("; ")} -- ${reason}.`,
    });
    await notify(tx, (await usersWithPermission("requests.approve", tx)).filter((u) => u !== user.id), null, `${quote.quoteNumber} (${quote.client.name}): variation ${v.number} to approve.`);
  });
  revalidatePath(`/quotes/${id}`);
  return { error: null };
}

export async function decideQuoteVariationAction(variationId: string, _prev: State, formData: FormData): Promise<State> {
  const user = await requirePermission("requests.approve");
  const v = await prisma.quoteVariation.findUniqueOrThrow({ where: { id: variationId }, include: { quote: { select: { id: true, quoteNumber: true } } } });
  if (v.status !== "PENDING") return { error: "This variation was already decided." };
  const self = makerCheckerError(user.id, v.createdById, "approve");
  if (self) return { error: self };
  const decision = String(formData.get("decision") ?? "");
  if (decision !== "approve" && decision !== "reject") return { error: "Choose approve or reject." };
  const note = String(formData.get("note") ?? "").trim().slice(0, 500);
  if (decision === "reject" && note.length < 3) return { error: "Give the reason for rejecting." };
  const n = await prisma.quoteVariation.updateMany({
    where: { id: variationId, status: "PENDING" },
    data: { status: decision === "approve" ? "APPROVED" : "REJECTED", decidedById: user.id, decidedAt: new Date(), decisionNote: note || null },
  });
  if (n.count !== 1) return { error: "This variation was already decided." };
  await audit(prisma, user, {
    action: decision === "approve" ? "QUOTE_VARIATION_APPROVED" : "QUOTE_VARIATION_REJECTED",
    module: "Quotes",
    entityType: "Quote",
    entityId: v.quote.id,
    reference: v.quote.quoteNumber,
    message: `${v.quote.quoteNumber} variation ${v.number} ${decision === "approve" ? "approved" : `rejected: ${note}`}.`,
  });
  revalidatePath(`/quotes/${v.quote.id}`);
  return { error: null };
}

function generateInvoiceNumber() {
  return nextInvoiceNumber(prisma);
}

export async function convertQuoteToInvoiceAction(id: string) {
  await requirePermission("invoices.manage");

  const quote = await prisma.quote.findUniqueOrThrow({
    where: { id },
    include: { items: { include: { variation: { select: { status: true } } } }, invoice: true, serviceRequest: { select: { jobs: { where: { status: { not: "CANCELLED" } }, select: { id: true } } } } },
  });

  if (quote.status !== "ACCEPTED" || quote.invoice) return;
  // Once work is opened from the quotation, it is billed through the job's
  // handover -- invoicing the quotation too would bill the customer twice.
  if ((quote.serviceRequest?.jobs.length ?? 0) > 0) return;
  const billable = quote.items.filter((i) => !i.variation || i.variation.status === "APPROVED");

  const invoiceNumber = await generateInvoiceNumber();
  const dueDate = new Date();
  dueDate.setDate(dueDate.getDate() + 14);

  const invoice = await prisma.invoice.create({
    data: {
      invoiceNumber,
      clientId: quote.clientId,
      shipmentId: quote.shipmentId,
      quoteId: quote.id,
      dueDate,
      notes: quote.notes,
      items: {
        create: billable.map((item) => ({
          description: item.description,
          quantity: item.quantity,
          unitPrice: item.unitPrice,
          serviceType: item.serviceType,
        })),
      },
    },
  });

  revalidatePath(`/quotes/${id}`);
  revalidatePath("/invoices");
  redirect(`/invoices/${invoice.id}`);
}

export async function deleteDraftQuoteAction(id: string) {
  await requireSuperAdmin();
  const quote = await prisma.quote.findUnique({ where: { id } });
  if (!quote || quote.status !== "DRAFT") {
    return;
  }
  await prisma.quote.delete({ where: { id } });
  revalidatePath("/quotes");
  redirect("/quotes");
}
