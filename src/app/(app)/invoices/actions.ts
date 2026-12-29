"use server";

import { unbilledServiceCharges } from "@/lib/handover";
import { canInvoice, type FinanceStatus } from "@/lib/handover-rules";
import { z } from "zod";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { requirePermission, requireSuperAdmin } from "@/lib/session";
import { recognizeInvoiceRevenue, recordAdvanceReceipt, recordInvoicePaymentCash, reverseInvoiceRevenue } from "@/lib/ledger";
import { nextFinanceNumber, nextInvoiceNumber } from "@/lib/numbering";
import { invoiceBalance, invoiceGrandTotal, invoiceTotals } from "@/lib/invoices";
import { businessDate, checkAdvanceApplication, creditState, FinanceRuleError, splitPayment } from "@/lib/finance-rules";
import { hasPermission } from "@/lib/permission-catalog";
import { advanceRemaining, clientOutstanding, syncInvoiceStatus } from "@/lib/finance";
import { audit } from "@/lib/audit";
import { getSettings } from "@/lib/settings";
import { approverError, CLEAR_INVOICE_APPROVAL, invoiceApprovalState } from "@/lib/invoice-approval";
import { notify, notifyOnce, usersWithPermission } from "@/lib/handover";

const paymentMethods = [
  "BANK_TRANSFER",
  "CASH",
  "CHECK",
  "CARD",
  "MOBILE_MONEY",
  "OTHER",
] as const;

const lineItemSchema = z.object({
  jobId: z.string(),
  description: z.string().min(1),
  quantity: z.coerce.number().positive(),
  unitPrice: z.coerce.number().nonnegative(),
});

const invoiceSchema = z.object({
  clientId: z.string().min(1, "Client is required"),
  shipmentId: z.string().optional().or(z.literal("")),
  dueDate: z.string().min(1, "Due date is required"),
  notes: z.string().optional().or(z.literal("")),
  items: z.array(lineItemSchema).min(1, "Add at least one line item"),
  discountAmount: z.coerce.number().min(0, "The discount can't be negative"),
  taxRate: z.coerce.number().min(0, "The tax rate can't be negative").max(100, "The tax rate is a percentage (0-100)"),
});

function generateInvoiceNumber() {
  return nextInvoiceNumber(prisma);
}

export async function createInvoiceAction(
  _prevState: { error: string | null },
  formData: FormData,
): Promise<{ error: string | null }> {
  await requirePermission("invoices.manage");

  const descriptions = formData.getAll("description[]") as string[];
  const quantities = formData.getAll("quantity[]") as string[];
  const unitPrices = formData.getAll("unitPrice[]") as string[];
  const jobIds = formData.getAll("jobId[]") as string[];

  const items = descriptions
    .map((description, i) => ({
      jobId: jobIds[i] ?? "",
      description,
      quantity: quantities[i],
      unitPrice: unitPrices[i],
    }))
    .filter((item) => item.description.trim() !== "");

  const parsed = invoiceSchema.safeParse({
    clientId: formData.get("clientId"),
    shipmentId: formData.get("shipmentId"),
    dueDate: formData.get("dueDate"),
    notes: formData.get("notes"),
    items,
    discountAmount: formData.get("discountAmount") || 0,
    taxRate: formData.get("taxRate") || 0,
  });

  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Invalid input" };
  }

  // Each line's job must belong to the invoiced client.
  const lineJobIds = [...new Set(parsed.data.items.map((i) => i.jobId).filter(Boolean))];
  if (lineJobIds.length > 0) {
    const jobs = await prisma.job.findMany({ where: { id: { in: lineJobIds } }, select: { id: true, jobNumber: true, clientId: true, status: true, financeStatus: true } });
    if (jobs.length !== lineJobIds.length || jobs.some((j) => j.clientId !== parsed.data.clientId)) return { error: "A line is linked to a job for a different client." };
    // A job is billed only after Operations handed it over and Finance accepted
    // it -- and its accepted charges from the job's Billing box, never twice.
    for (const j of jobs) {
      if (j.status === "CLOSED" || j.status === "CANCELLED") return { error: `${j.jobNumber} is ${j.status.toLowerCase()} -- it can't be invoiced.` };
      if (!canInvoice(j.financeStatus as FinanceStatus)) return { error: `${j.jobNumber} hasn't been accepted by Finance yet -- Operations sends it to Finance first, then invoice it from the job's Billing box.` };
      if (await unbilledServiceCharges(j.id)) return { error: `${j.jobNumber}'s accepted charges aren't billed yet -- invoice them from the job's Billing box first; use this form only for extra lines.` };
    }
  }

  const lineTotal = parsed.data.items.reduce((sum, i) => sum + i.quantity * i.unitPrice, 0);
  if (parsed.data.discountAmount > lineTotal + 0.005) return { error: "The discount can't be more than the invoice lines." };

  const invoiceNumber = await generateInvoiceNumber();

  const invoice = await prisma.invoice.create({
    data: {
      invoiceNumber,
      clientId: parsed.data.clientId,
      shipmentId: parsed.data.shipmentId || null,
      dueDate: new Date(parsed.data.dueDate),
      notes: parsed.data.notes || null,
      discountAmount: parsed.data.discountAmount,
      taxRate: parsed.data.taxRate,
      items: {
        create: parsed.data.items.map((item) => ({
          jobId: item.jobId || null,
          description: item.description,
          quantity: item.quantity,
          unitPrice: item.unitPrice,
        })),
      },
    },
  });

  revalidatePath("/invoices");
  redirect(`/invoices/${invoice.id}`);
}

type State = { error: string | null };
const ok: State = { error: null };

function refreshInvoice(id: string) {
  revalidatePath(`/invoices/${id}`);
  revalidatePath("/invoices");
  revalidatePath("/finance");
}

// Issuing an invoice is the accounting event: revenue is recognized the
// moment it goes to the client, not when cash arrives (Dr Accounts
// Receivable / Cr Service Revenue, Disbursements, Tax Payable).
// Issuing posts revenue and adds to what the client owes. Over the client's
// credit limit only someone who can authorize payments may issue it.
export async function issueInvoiceAction(id: string): Promise<State> {
  const user = await requirePermission("invoices.manage");
  const draft = await prisma.invoice.findUniqueOrThrow({ where: { id }, include: { items: true, client: true } });
  if (draft.status !== "DRAFT") return ok;
  if (draft.items.length === 0) return { error: "An invoice needs at least one line before it can be issued." };
  const approval = invoiceApprovalState({ total: invoiceGrandTotal(draft), approvalRequestedAt: draft.approvalRequestedAt, approvedAt: draft.approvedAt }, (await getSettings()).invoiceApprovalThreshold);
  if (approval === "NEEDED" || approval === "REQUESTED") {
    return { error: approval === "NEEDED" ? "This invoice is above the approval amount -- ask a manager to approve it first." : "Waiting for a manager to approve this invoice." };
  }
  const credit = creditState(draft.client.creditLimit === null ? null : Number(draft.client.creditLimit), await clientOutstanding(prisma, draft.clientId), invoiceGrandTotal(draft));
  if (credit?.over && !hasPermission(user.grant, "payments.authorize")) {
    const authorizers = (await usersWithPermission("payments.authorize")).filter((u) => u !== user.id);
    await notifyOnce(prisma, authorizers, draft.items.find((i) => i.jobId)?.jobId ?? null, `${draft.invoiceNumber} for ${draft.client.name} is over their credit limit (${credit.after.toFixed(2)} of ${credit.limit.toFixed(2)}) -- issue it if you approve.`, `CL:${draft.id}`);
    return { error: `Over the credit limit: ${draft.client.name} would owe ${credit.after.toFixed(2)} against a limit of ${credit.limit.toFixed(2)}. A manager who can authorize payments must issue this invoice -- they have been notified.` };
  }
  await prisma.$transaction(async (tx) => {
    const inv = await tx.invoice.findUniqueOrThrow({ where: { id }, include: { items: true } });
    if (inv.status !== "DRAFT") return;
    await tx.invoice.update({ where: { id }, data: { status: "SENT", issueDate: new Date() } });
    await recognizeInvoiceRevenue(tx, id, user.id);
    await audit(tx, user, {
      action: "INVOICE_SENT",
      module: "Billing",
      entityType: "Invoice",
      entityId: id,
      reference: inv.invoiceNumber,
      message: `Issued invoice ${inv.invoiceNumber} for ${invoiceGrandTotal(inv).toFixed(2)}${credit?.over ? ` (over the client's credit limit of ${credit.limit.toFixed(2)}, approved by ${user.name})` : ""}.`,
    });
  });
  refreshInvoice(id);
  return ok;
}

// Cancelling reverses the revenue entry. Anything already paid must be
// dealt with first (refunded, or moved to client credit) so money is never
// silently dropped.
export async function cancelInvoiceAction(id: string, _prev: State, formData: FormData): Promise<State> {
  const user = await requirePermission("invoices.cancel");
  const reason = String(formData.get("reason") ?? "").trim();
  if (!reason) return { error: "Give a reason for cancelling the invoice." };
  const inv = await prisma.invoice.findUniqueOrThrow({ where: { id }, include: { payments: true } });
  if (inv.status === "CANCELLED") return ok;
  if (inv.payments.length > 0) {
    return { error: "This invoice has payments recorded against it -- it can't be cancelled. Issue a credit by recording the correction with your accountant instead." };
  }
  await prisma.$transaction(async (tx) => {
    await tx.invoice.update({ where: { id }, data: { status: "CANCELLED", cancelledAt: new Date(), cancelReason: reason } });
    await reverseInvoiceRevenue(tx, id, user.id);
    await audit(tx, user, {
      action: "INVOICE_CANCELLED",
      module: "Billing",
      entityType: "Invoice",
      entityId: id,
      reference: inv.invoiceNumber,
      message: `Cancelled invoice ${inv.invoiceNumber}: ${reason}`,
    });
  });
  refreshInvoice(id);
  return ok;
}

const adjustmentsSchema = z.object({
  discountAmount: z.coerce.number().min(0, "The discount can't be negative"),
  taxRate: z.coerce.number().min(0, "The tax rate can't be negative").max(100, "The tax rate is a percentage (0-100)"),
});

// Discount and tax can only change while the invoice is a draft -- once
// issued, the amounts are in the ledger.
export async function updateInvoiceAdjustmentsAction(id: string, _prev: State, formData: FormData): Promise<State> {
  const user = await requirePermission("invoices.manage");
  const parsed = adjustmentsSchema.safeParse({ discountAmount: formData.get("discountAmount") || 0, taxRate: formData.get("taxRate") || 0 });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Invalid input" };
  const inv = await prisma.invoice.findUniqueOrThrow({ where: { id }, include: { items: true } });
  if (inv.status !== "DRAFT") return { error: "Discount and tax can only be changed on a draft invoice." };
  const t = invoiceTotals({ ...inv, discountAmount: 0, taxRate: 0 });
  if (parsed.data.discountAmount > t.serviceSubtotal + 0.005) {
    return { error: `The discount can't exceed the service fees (${t.serviceSubtotal.toFixed(2)}); re-charged costs aren't discounted.` };
  }
  await prisma.$transaction(async (tx) => {
    // New amounts need a fresh approval.
    await tx.invoice.update({ where: { id }, data: { ...parsed.data, ...CLEAR_INVOICE_APPROVAL } });
    await audit(tx, user, {
      action: "INVOICE_ADJUSTED",
      module: "Billing",
      entityType: "Invoice",
      entityId: id,
      reference: inv.invoiceNumber,
      message: `Set discount ${parsed.data.discountAmount.toFixed(2)} and tax ${parsed.data.taxRate}% on ${inv.invoiceNumber}.`,
    });
  });
  refreshInvoice(id);
  return ok;
}

const paymentSchema = z.object({
  amount: z.coerce.number().positive("Amount must be greater than zero"),
  method: z.enum(paymentMethods),
  reference: z.string().optional().or(z.literal("")),
  paidAt: z.string().min(1),
  moneyAccountId: z.string().optional().or(z.literal("")),
});

// A client payment: settles the invoice balance (Dr Cash/Bank / Cr
// Accounts Receivable); anything paid over the balance is kept as client
// credit (Dr Cash/Bank / Cr Client Advances) to use on a later invoice or
// refund -- the invoice never goes below zero.
export async function addPaymentAction(
  id: string,
  _prevState: { error: string | null },
  formData: FormData,
): Promise<{ error: string | null }> {
  const user = await requirePermission("payments.record");
  const parsed = paymentSchema.safeParse({
    amount: formData.get("amount"),
    method: formData.get("method"),
    reference: formData.get("reference"),
    paidAt: formData.get("paidAt"),
    moneyAccountId: formData.get("moneyAccountId") ?? "",
  });

  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Invalid input" };
  }
  const d = parsed.data;

  const invoice = await prisma.invoice.findUniqueOrThrow({ where: { id }, include: { items: true, payments: true, client: true } });
  if (invoice.status === "CANCELLED") return { error: "This invoice is cancelled." };
  if (invoice.status === "DRAFT") return { error: "Issue the invoice before recording a payment against it." };
  // Duplicate payments: a fully paid invoice takes no more money, and the
  // same transaction reference can't be recorded twice for one customer.
  if (invoiceBalance(invoice) <= 0.005) return { error: `${invoice.invoiceNumber} is already fully paid -- record extra money as a client advance instead.` };
  const ref = d.reference?.trim();
  if (ref) {
    const dup = await prisma.payment.findFirst({
      where: { reference: { equals: ref, mode: "insensitive" }, advanceId: null, invoice: { clientId: invoice.clientId } },
      select: { invoice: { select: { invoiceNumber: true } } },
    });
    if (dup) return { error: `A payment with reference ${ref} was already recorded on ${dup.invoice.invoiceNumber}.` };
  }
  const { applied, excess } = splitPayment(d.amount, invoiceBalance(invoice));
  const paidAt = businessDate(d.paidAt);

  await prisma.$transaction(async (tx) => {
    if (applied > 0) {
      const payment = await tx.payment.create({
        data: {
          invoiceId: id,
          amount: applied,
          method: d.method,
          reference: d.reference || null,
          paidAt,
          moneyAccountId: d.moneyAccountId || null,
        },
      });
      await recordInvoicePaymentCash(tx, payment.id, user.id);
    }
    let creditNumber: string | null = null;
    if (excess > 0) {
      const credit = await tx.clientAdvance.create({
        data: {
          advanceNumber: await nextFinanceNumber(tx, "ADV"),
          clientId: invoice.clientId,
          amount: excess,
          receivedAt: paidAt,
          method: d.method,
          reference: d.reference || null,
          source: "OVERPAYMENT",
          sourceInvoiceId: id,
          moneyAccountId: d.moneyAccountId || null,
          notes: `Overpayment on invoice ${invoice.invoiceNumber}`,
        },
      });
      await recordAdvanceReceipt(tx, credit.id, user.id);
      creditNumber = credit.advanceNumber;
    }
    await syncInvoiceStatus(tx, id);
    await audit(tx, user, {
      action: "PAYMENT_RECORDED",
      module: "Billing",
      entityType: "Invoice",
      entityId: id,
      reference: invoice.invoiceNumber,
      message: `Recorded client payment of ${d.amount.toFixed(2)} (${d.method.replace(/_/g, " ").toLowerCase()}) from ${invoice.client.name} against ${invoice.invoiceNumber}${creditNumber ? `; ${excess.toFixed(2)} over the balance kept as client credit ${creditNumber}` : ""}.`,
    });
  });

  refreshInvoice(id);
  revalidatePath("/finance/advances");
  return { error: null };
}

// Settles (part of) an invoice from the client's advance / credit balance:
// Dr Client Advances / Cr Accounts Receivable. No new money moves.
export async function applyAdvanceAction(id: string, _prev: State, formData: FormData): Promise<State> {
  const user = await requirePermission("payments.record");
  const advanceId = String(formData.get("advanceId") ?? "");
  const amount = Number(formData.get("amount"));
  if (!advanceId) return { error: "Choose the advance to use." };
  const invoice = await prisma.invoice.findUniqueOrThrow({ where: { id }, include: { items: true, payments: true } });
  if (invoice.status === "CANCELLED") return { error: "This invoice is cancelled." };
  const advance = await prisma.clientAdvance.findUniqueOrThrow({ where: { id: advanceId } });
  if (advance.clientId !== invoice.clientId) return { error: "That advance belongs to a different client." };

  try {
    await prisma.$transaction(async (tx) => {
      const { remaining } = await advanceRemaining(tx, advanceId);
      const problem = checkAdvanceApplication(amount, remaining, invoiceBalance(invoice));
      if (problem) throw new FinanceRuleError(problem);
      const payment = await tx.payment.create({
        data: { invoiceId: id, amount, method: "ADVANCE", advanceId, reference: advance.advanceNumber, paidAt: new Date() },
      });
      await recordInvoicePaymentCash(tx, payment.id, user.id);
      await syncInvoiceStatus(tx, id);
      await audit(tx, user, {
        action: "ADVANCE_APPLIED",
        module: "Billing",
        entityType: "Invoice",
        entityId: id,
        reference: invoice.invoiceNumber,
        message: `Applied ${amount.toFixed(2)} from client advance ${advance.advanceNumber} to invoice ${invoice.invoiceNumber}.`,
      });
    });
  } catch (e) {
    if (e instanceof FinanceRuleError) return { error: e.message };
    throw e;
  }
  refreshInvoice(id);
  revalidatePath(`/finance/advances/${advanceId}`);
  revalidatePath("/finance/advances");
  return ok;
}

export async function deleteDraftInvoiceAction(id: string) {
  await requireSuperAdmin();
  const invoice = await prisma.invoice.findUnique({ where: { id } });
  if (!invoice || invoice.status !== "DRAFT") {
    return;
  }
  await prisma.invoice.delete({ where: { id } });
  revalidatePath("/invoices");
  redirect("/invoices");
}

// ---------------------------------------------------------------------------
// Approval of big invoices (maker-checker)
// ---------------------------------------------------------------------------

export async function requestInvoiceApprovalAction(id: string): Promise<State> {
  const user = await requirePermission("invoices.manage");
  const inv = await prisma.invoice.findUniqueOrThrow({ where: { id }, include: { items: true, client: { select: { name: true } } } });
  if (inv.status !== "DRAFT") return { error: "Only a draft invoice needs approval." };
  if (inv.items.length === 0) return { error: "Add the invoice lines first." };
  const state = invoiceApprovalState({ total: invoiceGrandTotal(inv), approvalRequestedAt: inv.approvalRequestedAt, approvedAt: inv.approvedAt }, (await getSettings()).invoiceApprovalThreshold);
  if (state !== "NEEDED") return state === "NOT_NEEDED" ? { error: "This invoice doesn't need approval." } : ok;
  await prisma.$transaction(async (tx) => {
    await tx.invoice.update({ where: { id }, data: { approvalRequestedAt: new Date(), approvalRequestedById: user.id } });
    await audit(tx, user, {
      action: "INVOICE_APPROVAL_REQUESTED",
      module: "Billing",
      entityType: "Invoice",
      entityId: id,
      reference: inv.invoiceNumber,
      message: `${user.name} asked for approval of ${inv.invoiceNumber} (${invoiceGrandTotal(inv).toFixed(2)}).`,
    });
    const approvers = (await usersWithPermission("payments.authorize", tx)).filter((u) => u !== user.id);
    await notify(tx, approvers, inv.items.find((i) => i.jobId)?.jobId ?? null, `Approve invoice ${inv.invoiceNumber} for ${inv.client.name}: ${invoiceGrandTotal(inv).toFixed(2)}.`);
  });
  refreshInvoice(id);
  return ok;
}

export async function approveInvoiceAction(id: string): Promise<State> {
  const user = await requirePermission("invoices.manage", "payments.authorize");
  const inv = await prisma.invoice.findUniqueOrThrow({ where: { id }, include: { items: true } });
  if (inv.status !== "DRAFT") return { error: "Only a draft invoice can be approved." };
  if (!inv.approvalRequestedAt) return { error: "Approval hasn't been requested." };
  const err = approverError({ id: user.id, superAdmin: user.grant.superAdmin, canAuthorize: hasPermission(user.grant, "payments.authorize") }, inv.approvalRequestedById);
  if (err) return { error: err };
  await prisma.$transaction(async (tx) => {
    await tx.invoice.update({ where: { id }, data: { approvedAt: new Date(), approvedById: user.id } });
    await audit(tx, user, {
      action: "INVOICE_APPROVED",
      module: "Billing",
      entityType: "Invoice",
      entityId: id,
      reference: inv.invoiceNumber,
      message: `${user.name} approved ${inv.invoiceNumber} (${invoiceGrandTotal(inv).toFixed(2)}).`,
    });
    if (inv.approvalRequestedById) await notify(tx, [inv.approvalRequestedById], inv.items.find((i) => i.jobId)?.jobId ?? null, `Invoice ${inv.invoiceNumber} was approved -- it can be issued.`);
  });
  refreshInvoice(id);
  return ok;
}
