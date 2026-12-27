"use server";

// Bank reconciliation: statement lines (pasted from the bank's file or added
// one by one) are matched to the movements recorded on that account. A
// matched cheque payment marks the cheque cleared.
import { revalidatePath } from "next/cache";
import type { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { requirePermission, type CurrentUser } from "@/lib/session";
import { audit } from "@/lib/audit";
import { parseStatement, signedBookAmount, suggestMatch } from "@/lib/finance-tools-rules";
import { unmatchedBook } from "@/lib/reconcile";

type State = { error: string | null };
const ok: State = { error: null };

function refresh() {
  revalidatePath("/finance/reconcile");
  revalidatePath("/finance");
  revalidatePath("/finance/cheques");
}

async function reconcilable(accountId: string) {
  const a = await prisma.moneyAccount.findUnique({ where: { id: accountId } });
  return a && (a.kind === "BANK" || a.kind === "MOBILE_MONEY") ? a : null;
}

export async function addStatementLinesAction(accountId: string, _prev: State, fd: FormData): Promise<State> {
  const user = await requirePermission("finance.banking");
  const account = await reconcilable(accountId);
  if (!account) return { error: "Choose a bank or mobile money account." };
  const parsed = parseStatement(String(fd.get("lines") ?? ""));
  if ("error" in parsed) return { error: parsed.error };
  // The same line pasted twice (same date, amount and description) is skipped.
  const existing = await prisma.bankStatementLine.findMany({
    where: { moneyAccountId: accountId, date: { in: [...new Set(parsed.rows.map((r) => new Date(`${r.date}T00:00:00Z`)))] } },
    select: { date: true, amount: true, description: true },
  });
  const key = (d: string, a: number, desc: string) => `${d}|${Math.round(a * 100)}|${desc.trim().toLowerCase()}`;
  const seen = new Set(existing.map((e) => key(e.date.toISOString().slice(0, 10), Number(e.amount), e.description)));
  const fresh = parsed.rows.filter((r) => !seen.has(key(r.date, r.amount, r.description)));
  if (fresh.length === 0) return { error: "All of these lines are already on the statement." };
  await prisma.$transaction(async (tx) => {
    await tx.bankStatementLine.createMany({
      data: fresh.map((r) => ({ moneyAccountId: accountId, date: new Date(`${r.date}T00:00:00Z`), description: r.description, reference: r.reference, amount: r.amount, createdById: user.id })),
    });
    await audit(tx, user, {
      action: "BANK_STATEMENT_ADDED",
      module: "Finance",
      entityType: "MoneyAccount",
      entityId: accountId,
      reference: account.name,
      message: `${fresh.length} statement line(s) added to ${account.name}${parsed.rows.length > fresh.length ? ` (${parsed.rows.length - fresh.length} already there, skipped)` : ""}.`,
    });
  });
  refresh();
  return ok;
}

// A cheque that appears on the statement has cleared: same account, issued,
// the cheque number in the line's reference or description, same amount.
async function clearChequeFor(tx: Prisma.TransactionClient, user: CurrentUser, accountId: string, line: { date: Date; reference: string | null; description: string; amount: number }) {
  if (line.amount >= 0) return;
  const issued = await tx.cheque.findMany({ where: { moneyAccountId: accountId, status: "ISSUED" } });
  const text = `${line.reference ?? ""} ${line.description}`;
  const c = issued.find((x) => Math.round(Number(x.amount) * 100) === Math.round(-line.amount * 100) && new RegExp(`(^|\\D)${x.chequeNumber.replace(/[^A-Za-z0-9]/g, "")}(\\D|$)`).test(text));
  if (!c) return;
  await tx.cheque.update({ where: { id: c.id }, data: { status: "CLEARED", clearedAt: line.date } });
  await audit(tx, user, { action: "CHEQUE_CLEARED", module: "Finance", entityType: "Cheque", entityId: c.id, reference: c.chequeNumber, message: `Cheque ${c.chequeNumber} cleared -- matched on the bank statement of ${line.date.toISOString().slice(0, 10)}.` });
}

async function doMatch(tx: Prisma.TransactionClient, user: CurrentUser, lineId: string, ledgerLineId: string) {
  const line = await tx.bankStatementLine.findUniqueOrThrow({ where: { id: lineId }, include: { moneyAccount: true } });
  if (line.ledgerLineId) throw new Error("This statement line is already matched.");
  const book = await tx.ledgerLine.findUnique({ where: { id: ledgerLineId }, include: { statementLine: { select: { id: true } }, transaction: { select: { memo: true } } } });
  if (!book || book.accountId !== line.moneyAccount.accountId) throw new Error("That movement isn't on this account.");
  if (book.statementLine) throw new Error("That movement is already matched to another statement line.");
  if (Math.round(signedBookAmount(book.direction, Number(book.amount)) * 100) !== Math.round(Number(line.amount) * 100)) throw new Error("The amounts differ -- only the same amount can be matched.");
  await tx.bankStatementLine.update({ where: { id: lineId }, data: { ledgerLineId, matchedById: user.id, matchedAt: new Date() } });
  await clearChequeFor(tx, user, line.moneyAccountId, { date: line.date, reference: line.reference, description: line.description, amount: Number(line.amount) });
  return { line, memo: book.transaction.memo };
}

export async function matchStatementLineAction(lineId: string, _prev: State, fd: FormData): Promise<State> {
  const user = await requirePermission("finance.banking");
  const ledgerLineId = String(fd.get("ledgerLineId") ?? "");
  if (!ledgerLineId) return { error: "Choose the movement in the books." };
  try {
    await prisma.$transaction(async (tx) => {
      const { line, memo } = await doMatch(tx, user, lineId, ledgerLineId);
      await audit(tx, user, {
        action: "BANK_LINE_MATCHED",
        module: "Finance",
        entityType: "BankStatementLine",
        entityId: lineId,
        reference: line.moneyAccount.name,
        message: `${line.moneyAccount.name}: statement ${line.date.toISOString().slice(0, 10)} "${line.description}" ${Number(line.amount).toFixed(2)} matched to "${memo}".`,
      });
    });
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Couldn't match." };
  }
  refresh();
  return ok;
}

/** Matches every unmatched line that has exactly one clear suggestion. */
export async function autoMatchAction(accountId: string): Promise<State> {
  const user = await requirePermission("finance.banking");
  const account = await reconcilable(accountId);
  if (!account) return { error: "Choose a bank or mobile money account." };
  let matched = 0;
  await prisma.$transaction(async (tx) => {
    const lines = await tx.bankStatementLine.findMany({ where: { moneyAccountId: accountId, ledgerLineId: null }, orderBy: { date: "asc" } });
    let book = await unmatchedBook(tx, account.accountId);
    for (const l of lines) {
      const s = suggestMatch({ date: l.date.toISOString().slice(0, 10), amount: Number(l.amount) }, book);
      if (!s) continue;
      await doMatch(tx, user, l.id, s.id);
      book = book.filter((b) => b.id !== s.id);
      matched++;
    }
    if (matched) await audit(tx, user, { action: "BANK_LINES_AUTO_MATCHED", module: "Finance", entityType: "MoneyAccount", entityId: accountId, reference: account.name, message: `${account.name}: ${matched} statement line(s) matched automatically (same amount, closest date within a week).` });
  });
  refresh();
  return matched ? ok : { error: "No clear matches found -- match the remaining lines by hand." };
}

export async function unmatchStatementLineAction(lineId: string): Promise<State> {
  const user = await requirePermission("finance.banking");
  const line = await prisma.bankStatementLine.findUniqueOrThrow({ where: { id: lineId }, include: { moneyAccount: { select: { name: true } } } });
  if (!line.ledgerLineId) return { error: "This line isn't matched." };
  await prisma.$transaction(async (tx) => {
    await tx.bankStatementLine.update({ where: { id: lineId }, data: { ledgerLineId: null, matchedById: null, matchedAt: null } });
    await audit(tx, user, { action: "BANK_LINE_UNMATCHED", module: "Finance", entityType: "BankStatementLine", entityId: lineId, reference: line.moneyAccount.name, message: `${line.moneyAccount.name}: statement ${line.date.toISOString().slice(0, 10)} "${line.description}" unmatched.` });
  });
  refresh();
  return ok;
}

export async function deleteStatementLineAction(lineId: string): Promise<State> {
  const user = await requirePermission("finance.banking");
  const line = await prisma.bankStatementLine.findUniqueOrThrow({ where: { id: lineId }, include: { moneyAccount: { select: { name: true } } } });
  if (line.ledgerLineId) return { error: "Unmatch the line first." };
  await prisma.$transaction(async (tx) => {
    await tx.bankStatementLine.delete({ where: { id: lineId } });
    await audit(tx, user, { action: "BANK_LINE_DELETED", module: "Finance", entityType: "BankStatementLine", entityId: lineId, reference: line.moneyAccount.name, message: `${line.moneyAccount.name}: statement line ${line.date.toISOString().slice(0, 10)} "${line.description}" ${Number(line.amount).toFixed(2)} removed (entered by mistake).` });
  });
  refresh();
  return ok;
}
