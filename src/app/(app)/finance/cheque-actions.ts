"use server";

// Cheque register: prepared by Finance, signed by someone who can authorize
// payments (never the preparer), issued (which records the payment -- for
// a linked expense request, the request is paid by this cheque), cleared
// when it appears on the bank statement, or cancelled before issue.
import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/prisma";
import { requirePermission } from "@/lib/session";
import { audit } from "@/lib/audit";
import { makerCheckerError } from "@/lib/maker-checker";
import { notify, usersWithPermission } from "@/lib/handover";
import { checkCheque, chequeMove, type ChequeStatus, type ChequeStep } from "@/lib/finance-tools-rules";
import { preparePayment, recordPayment } from "@/lib/expense-request-pay";

type State = { error: string | null };
const ok: State = { error: null };
const text = (fd: FormData, k: string, max = 300) => String(fd.get(k) ?? "").trim().slice(0, max);

function refresh(requestId?: string | null) {
  revalidatePath("/finance/cheques");
  revalidatePath("/finance");
  if (requestId) revalidatePath(`/expense-requests/${requestId}`);
}

export async function prepareChequeAction(_prev: State, fd: FormData): Promise<State> {
  const user = await requirePermission("expenses.pay", "bills.pay");
  const input = {
    chequeNumber: text(fd, "chequeNumber", 30),
    payee: text(fd, "payee", 200),
    amount: Number(fd.get("amount")),
    chequeDate: text(fd, "chequeDate", 10),
    purpose: text(fd, "purpose", 300),
  };
  const requestId = text(fd, "expenseRequestId", 50) || null;
  let request: { id: string; requestNumber: string; amount: number; requestedBy: string } | null = null;
  if (requestId) {
    const r = await prisma.expenseRequest.findUnique({ where: { id: requestId }, include: { requestedBy: { select: { name: true } }, cheque: { select: { status: true, chequeNumber: true } } } });
    if (!r || r.status !== "APPROVED") return { error: "That expense request isn't approved and waiting for payment." };
    if (r.cheque && r.cheque.status !== "CANCELLED") return { error: `Cheque ${r.cheque.chequeNumber} is already prepared for that request.` };
    request = { id: r.id, requestNumber: r.requestNumber, amount: Number(r.amount), requestedBy: r.requestedBy.name };
    // A cheque for a request is for exactly the approved amount, to the officer.
    if (!input.payee) input.payee = request.requestedBy;
    if (!(input.amount > 0)) input.amount = request.amount;
    if (Math.round(input.amount * 100) !== Math.round(request.amount * 100)) return { error: `The cheque must be for the approved ${request.amount.toFixed(2)}.` };
    if (!input.purpose) input.purpose = `Expense request ${request.requestNumber}`;
  }
  const bad = checkCheque(input);
  if (bad) return { error: bad };
  const moneyAccountId = text(fd, "moneyAccountId", 50);
  const account = await prisma.moneyAccount.findUnique({ where: { id: moneyAccountId } });
  if (!account || !account.active || account.kind !== "BANK") return { error: "Choose the bank account the cheque is drawn on." };
  if (await prisma.cheque.count({ where: { moneyAccountId, chequeNumber: input.chequeNumber } })) return { error: `Cheque number ${input.chequeNumber} is already in the register for ${account.name}.` };
  // Old cancelled cheque for the same request: the link moves to the new cheque.
  if (request) await prisma.cheque.updateMany({ where: { expenseRequestId: request.id, status: "CANCELLED" }, data: { expenseRequestId: null } });

  await prisma.$transaction(async (tx) => {
    const c = await tx.cheque.create({
      data: { ...input, chequeDate: new Date(`${input.chequeDate}T00:00:00Z`), moneyAccountId, expenseRequestId: request?.id ?? null, preparedById: user.id },
    });
    await audit(tx, user, {
      action: "CHEQUE_PREPARED",
      module: "Finance",
      entityType: "Cheque",
      entityId: c.id,
      reference: input.chequeNumber,
      message: `Cheque ${input.chequeNumber} (${account.name}) prepared: ${input.amount.toFixed(2)} to ${input.payee} -- ${input.purpose}.`,
    });
    await notify(tx, (await usersWithPermission("payments.authorize", tx)).filter((u) => u !== user.id), null, `Cheque ${input.chequeNumber} for ${input.amount.toFixed(2)} to ${input.payee} is ready to sign.`);
  });
  refresh(request?.id);
  return ok;
}

async function move(id: string, step: ChequeStep) {
  const c = await prisma.cheque.findUniqueOrThrow({ where: { id } });
  const to = chequeMove(step, c.status as ChequeStatus);
  return { c, to };
}

export async function signChequeAction(id: string): Promise<State> {
  const user = await requirePermission("payments.authorize");
  const { c, to } = await move(id, "sign");
  if (!to) return { error: `Cheque ${c.chequeNumber} is ${c.status.toLowerCase()} -- it can't be signed now.` };
  const self = makerCheckerError(user.id, c.preparedById, "approve");
  if (self) return { error: "You prepared this cheque -- someone else who can authorize payments signs it." };
  const n = await prisma.cheque.updateMany({ where: { id, status: "PREPARED" }, data: { status: to, signedById: user.id, signedAt: new Date() } });
  if (n.count !== 1) return { error: "This cheque changed -- reload the page." };
  await audit(prisma, user, { action: "CHEQUE_SIGNED", module: "Finance", entityType: "Cheque", entityId: id, reference: c.chequeNumber, message: `Cheque ${c.chequeNumber} signed (${Number(c.amount).toFixed(2)} to ${c.payee}).` });
  refresh(c.expenseRequestId);
  return ok;
}

export async function issueChequeAction(id: string, _prev: State, fd: FormData): Promise<State> {
  const user = await requirePermission("expenses.pay", "bills.pay");
  const { c, to } = await move(id, "issue");
  if (!to) return { error: `Cheque ${c.chequeNumber} is ${c.status.toLowerCase()} -- ${c.status === "PREPARED" ? "it has to be signed first" : "it can't be issued now"}.` };
  // Linked to an expense request: issuing pays it -- with every payment check.
  const ready = c.expenseRequestId
    ? await preparePayment(user, c.expenseRequestId, { paidFromId: c.moneyAccountId, paymentMethod: "CHECK", reference: `Cheque ${c.chequeNumber}`, overBudgetReason: text(fd, "overBudgetReason", 500) })
    : null;
  if (ready && "error" in ready) return { error: ready.error };
  try {
    await prisma.$transaction(async (tx) => {
      const n = await tx.cheque.updateMany({ where: { id, status: "SIGNED" }, data: { status: to, issuedById: user.id, issuedAt: new Date() } });
      if (n.count !== 1) throw new Error("This cheque changed -- reload the page.");
      if (ready) await recordPayment(tx, user, ready);
      await audit(tx, user, {
        action: "CHEQUE_ISSUED",
        module: "Finance",
        entityType: "Cheque",
        entityId: id,
        reference: c.chequeNumber,
        message: `Cheque ${c.chequeNumber} issued to ${c.payee} (${Number(c.amount).toFixed(2)})${ready ? ` -- pays ${ready.request.requestNumber}` : ""}.`,
      });
    });
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Couldn't issue the cheque." };
  }
  refresh(c.expenseRequestId);
  return ok;
}

export async function cancelChequeAction(id: string, _prev: State, fd: FormData): Promise<State> {
  const user = await requirePermission("expenses.pay", "bills.pay");
  const { c, to } = await move(id, "cancel");
  if (!to) return { error: `Cheque ${c.chequeNumber} is ${c.status.toLowerCase()} -- an issued cheque can't be cancelled here.` };
  const reason = text(fd, "reason", 500);
  if (reason.length < 3) return { error: "Give the reason (e.g. spoiled, wrong amount)." };
  const n = await prisma.cheque.updateMany({ where: { id, status: c.status }, data: { status: to, cancelledById: user.id, cancelledAt: new Date(), cancelReason: reason } });
  if (n.count !== 1) return { error: "This cheque changed -- reload the page." };
  await audit(prisma, user, { action: "CHEQUE_CANCELLED", module: "Finance", entityType: "Cheque", entityId: id, reference: c.chequeNumber, message: `Cheque ${c.chequeNumber} cancelled: ${reason}.` });
  refresh(c.expenseRequestId);
  return ok;
}

// Cleared by the bank: normally set by matching the bank statement; this is
// for a cheque seen cleared without a statement import.
export async function clearChequeAction(id: string, _prev: State, fd: FormData): Promise<State> {
  const user = await requirePermission("finance.banking");
  const { c, to } = await move(id, "clear");
  if (!to) return { error: `Cheque ${c.chequeNumber} is ${c.status.toLowerCase()} -- only an issued cheque clears.` };
  const day = text(fd, "clearedOn", 10);
  const clearedAt = /^\d{4}-\d{2}-\d{2}$/.test(day) ? new Date(`${day}T00:00:00Z`) : new Date();
  if (clearedAt > new Date()) return { error: "The cleared date can't be in the future." };
  const n = await prisma.cheque.updateMany({ where: { id, status: "ISSUED" }, data: { status: to, clearedAt } });
  if (n.count !== 1) return { error: "This cheque changed -- reload the page." };
  await audit(prisma, user, { action: "CHEQUE_CLEARED", module: "Finance", entityType: "Cheque", entityId: id, reference: c.chequeNumber, message: `Cheque ${c.chequeNumber} cleared by the bank on ${clearedAt.toISOString().slice(0, 10)}.` });
  refresh(c.expenseRequestId);
  return ok;
}
