// Finance dashboard figures, from the existing records and accounting rules:
// revenue and expenses come from the ledger (so costs re-charged to customers
// are not company expenses, and quotations are never revenue); payments are
// real customer payments, not advances applied; balances use the invoice
// rules already used everywhere else.
import { prisma } from "@/lib/prisma";
import type { Prisma } from "@/generated/prisma/client";
import { invoiceBalance, invoiceGrandTotal } from "@/lib/invoices";

export const RANGES = [
  { key: "month", label: "This month" },
  { key: "last", label: "Last month" },
  { key: "quarter", label: "This quarter" },
  { key: "year", label: "This year" },
] as const;
export type RangeKey = (typeof RANGES)[number]["key"];
export type Period = { key: RangeKey; label: string; from: Date; to: Date; prevFrom: Date; prevTo: Date };

/** [from, to) of the chosen period and the one before it. */
export function periodOf(key: string | undefined, now = new Date()): Period {
  const y = now.getFullYear();
  const m = now.getMonth();
  const k = (RANGES.some((r) => r.key === key) ? key : "month") as RangeKey;
  const label = RANGES.find((r) => r.key === k)!.label;
  if (k === "last") return { key: k, label, from: new Date(y, m - 1, 1), to: new Date(y, m, 1), prevFrom: new Date(y, m - 2, 1), prevTo: new Date(y, m - 1, 1) };
  if (k === "quarter") {
    const q = Math.floor(m / 3) * 3;
    return { key: k, label, from: new Date(y, q, 1), to: new Date(y, q + 3, 1), prevFrom: new Date(y, q - 3, 1), prevTo: new Date(y, q, 1) };
  }
  if (k === "year") return { key: k, label, from: new Date(y, 0, 1), to: new Date(y + 1, 0, 1), prevFrom: new Date(y - 1, 0, 1), prevTo: new Date(y, 0, 1) };
  return { key: k, label, from: new Date(y, m, 1), to: new Date(y, m + 1, 1), prevFrom: new Date(y, m - 1, 1), prevTo: new Date(y, m, 1) };
}

/** "+12%" against the previous period -- only when the previous period had figures. */
export function change(now: number, before: number, upIsGood = true): { text: string; good: boolean } | null {
  if (before <= 0.005) return null;
  const pct = Math.round(((now - before) / before) * 100);
  return { text: `${pct >= 0 ? "↑" : "↓"} ${Math.abs(pct)}% vs previous`, good: pct >= 0 ? upIsGood : !upIsGood };
}

/** Income and expense posted to the ledger in [from, to): revenue = credits − debits on revenue accounts. */
export async function ledgerTotals(from: Date, to: Date) {
  const rows = await prisma.$queryRaw<{ type: string; amount: string }[]>`
    SELECT a.type::text AS type,
           COALESCE(SUM(CASE WHEN l.direction = 'CREDIT' THEN l.amount ELSE -l.amount END), 0)::text AS amount
      FROM ledger_lines l
      JOIN accounts a ON a.id = l."accountId"
      JOIN ledger_transactions t ON t.id = l."transactionId"
     WHERE t."transactionDate" >= ${from} AND t."transactionDate" < ${to} AND a.type IN ('REVENUE', 'EXPENSE')
     GROUP BY a.type`;
  const v = (t: string) => Number(rows.find((r) => r.type === t)?.amount ?? 0);
  const revenue = v("REVENUE");
  const expenses = -v("EXPENSE");
  return { revenue, expenses, net: revenue - expenses };
}

/** Revenue and expenses per month, for the last `months` months (oldest first). */
export async function monthlyLedger(months: number, now = new Date()) {
  const start = new Date(now.getFullYear(), now.getMonth() - (months - 1), 1);
  const rows = await prisma.$queryRaw<{ m: Date; type: string; amount: string }[]>`
    SELECT date_trunc('month', t."transactionDate") AS m, a.type::text AS type,
           COALESCE(SUM(CASE WHEN l.direction = 'CREDIT' THEN l.amount ELSE -l.amount END), 0)::text AS amount
      FROM ledger_lines l
      JOIN accounts a ON a.id = l."accountId"
      JOIN ledger_transactions t ON t.id = l."transactionId"
     WHERE t."transactionDate" >= ${start} AND a.type IN ('REVENUE', 'EXPENSE')
     GROUP BY 1, 2`;
  const out = [];
  for (let i = 0; i < months; i++) {
    const d = new Date(start.getFullYear(), start.getMonth() + i, 1);
    const same = (r: { m: Date }) => new Date(r.m).getFullYear() === d.getFullYear() && new Date(r.m).getMonth() === d.getMonth();
    const revenue = Number(rows.find((r) => same(r) && r.type === "REVENUE")?.amount ?? 0);
    const expenses = -Number(rows.find((r) => same(r) && r.type === "EXPENSE")?.amount ?? 0);
    out.push({ label: d.toLocaleString("en-US", { month: "short" }), revenue, expenses });
  }
  return out;
}

const issuedInvoice: Prisma.InvoiceWhereInput = { status: { notIn: ["DRAFT", "CANCELLED"] } };
const invoiceInclude = { items: true, payments: true } satisfies Prisma.InvoiceInclude;

export const TX_TYPES: Record<string, { label: string; sources: Prisma.LedgerTransactionWhereInput["sourceType"] }> = {
  invoice: { label: "Invoice", sources: { in: ["INVOICE_REVENUE", "INVOICE_REVERSAL"] } },
  payment: { label: "Customer payment", sources: { in: ["INVOICE_PAYMENT"] } },
  advance: { label: "Customer advance / refund", sources: { in: ["ADVANCE_RECEIPT", "ADVANCE_REFUND"] } },
  expense: { label: "Expense", sources: { in: ["EXPENSE_ACCRUAL", "EXPENSE_PAYOUT", "EXPENSE_REVERSAL"] } },
  staff: { label: "Staff advance", sources: { in: ["STAFF_ADVANCE", "STAFF_ADVANCE_SETTLEMENT"] } },
  supplier: { label: "Supplier payment", sources: { in: ["SUPPLIER_PAYMENT"] } },
  transfer: { label: "Transfer", sources: { in: ["TRANSFER"] } },
  manual: { label: "Journal entry", sources: { in: ["MANUAL"] } },
};
const TYPE_OF: Record<string, string> = Object.fromEntries(Object.entries(TX_TYPES).flatMap(([, t]) => ((t.sources as { in: string[] }).in ?? []).map((s) => [s, t.label])));

export type TxFilters = { type?: string; account?: string; method?: string; client?: string };

export async function financeData(p: Period, f: TxFilters) {
  const today = new Date(new Date().setHours(0, 0, 0, 0));
  const [inPeriod, inPrev, openInvoices, paid, paidPrev, totals, totalsPrev, monthly] = await Promise.all([
    prisma.invoice.findMany({ where: { ...issuedInvoice, issueDate: { gte: p.from, lt: p.to } }, include: invoiceInclude }),
    prisma.invoice.findMany({ where: { ...issuedInvoice, issueDate: { gte: p.prevFrom, lt: p.prevTo } }, include: { items: true } }),
    prisma.invoice.findMany({ where: { status: { notIn: ["DRAFT", "CANCELLED", "PAID"] } }, include: invoiceInclude }),
    // New money from customers (advances applied to an invoice are not new money).
    prisma.payment.aggregate({ where: { advanceId: null, paidAt: { gte: p.from, lt: p.to }, invoice: { status: { not: "CANCELLED" } } }, _sum: { amount: true }, _count: true }),
    prisma.payment.aggregate({ where: { advanceId: null, paidAt: { gte: p.prevFrom, lt: p.prevTo }, invoice: { status: { not: "CANCELLED" } } }, _sum: { amount: true } }),
    ledgerTotals(p.from, p.to),
    ledgerTotals(p.prevFrom, p.prevTo),
    monthlyLedger(6),
  ]);

  const invoiced = inPeriod.reduce((s, i) => s + invoiceGrandTotal(i), 0);
  const invoicedPrev = inPrev.reduce((s, i) => s + invoiceGrandTotal(i), 0);
  const balances = openInvoices.map((i) => ({ i, b: invoiceBalance(i) })).filter((x) => x.b > 0.005);
  const outstanding = balances.reduce((s, x) => s + x.b, 0);
  const overdue = balances.filter((x) => x.i.dueDate < today);
  const overdueAmount = overdue.reduce((s, x) => s + x.b, 0);

  // Collection of the invoices issued in the period.
  const periodBal = inPeriod.map((i) => ({ total: invoiceGrandTotal(i), bal: Math.max(0, invoiceBalance(i)), late: i.dueDate < today }));
  const collected = periodBal.reduce((s, x) => s + (x.total - x.bal), 0);
  const notDue = periodBal.filter((x) => !x.late).reduce((s, x) => s + x.bal, 0);
  const late = periodBal.filter((x) => x.late).reduce((s, x) => s + x.bal, 0);

  // Money waiting to go out.
  const [reqApproved, costsApproved, bills] = await Promise.all([
    prisma.expenseRequest.aggregate({ where: { status: "APPROVED" }, _sum: { amount: true }, _count: true }),
    prisma.expense.aggregate({ where: { status: "APPROVED", supplierBillId: null }, _sum: { amount: true }, _count: true }),
    prisma.supplierBill.findMany({ where: { status: { in: ["OPEN", "PARTIALLY_PAID"] } }, select: { id: true, dueDate: true, lines: { select: { amount: true } }, payments: { select: { amount: true } } } }),
  ]);
  const billOpen = bills.map((b) => ({ due: b.dueDate, open: b.lines.reduce((s, l) => s + Number(l.amount), 0) - b.payments.reduce((s, x) => s + Number(x.amount), 0) })).filter((b) => b.open > 0.005);
  const pendingCount = reqApproved._count + costsApproved._count + billOpen.length;
  const pendingAmount = Number(reqApproved._sum.amount ?? 0) + Number(costsApproved._sum.amount ?? 0) + billOpen.reduce((s, b) => s + b.open, 0);

  return {
    kpi: {
      invoiced: { amount: invoiced, count: inPeriod.length, delta: change(invoiced, invoicedPrev) },
      received: { amount: Number(paid._sum.amount ?? 0), count: paid._count, delta: change(Number(paid._sum.amount ?? 0), Number(paidPrev._sum.amount ?? 0)) },
      outstanding: { amount: outstanding, count: balances.length },
      overdue: { amount: overdueAmount, count: overdue.length },
      expenses: { amount: totals.expenses, delta: change(totals.expenses, totalsPrev.expenses, false) },
      pending: { amount: pendingAmount, count: pendingCount },
    },
    totals,
    monthly,
    collection: { collected, notDue, late, issued: periodBal.reduce((s, x) => s + x.total, 0) },
    queues: await financeQueues(),
    transactions: await recentTransactions(p, f),
    billsOverdue: billOpen.filter((b) => b.due < today).length,
  };
}

type Queue = { key: string; label: string; count: number; amount: number | null; oldest: Date | null; href: string };

export async function financeQueues(): Promise<Queue[]> {
  const [handover, noQuote, toInvoice, drafts, toApprove, toPay, bills, unmatched] = await Promise.all([
    prisma.job.findMany({ where: { financeStatus: { in: ["PENDING_REVIEW", "UNDER_REVIEW", "AMENDMENT_REQUESTED"] } }, select: { updatedAt: true }, orderBy: { updatedAt: "asc" } }),
    prisma.serviceRequest.findMany({ where: { status: { in: ["SUBMITTED", "REVIEWED"] }, quoteId: null }, select: { createdAt: true }, orderBy: { createdAt: "asc" } }),
    prisma.job.findMany({ where: { status: "COMPLETED", financeStatus: "ACCEPTED", invoiceItems: { none: {} } }, select: { completedAt: true }, orderBy: { completedAt: "asc" } }),
    prisma.invoice.findMany({ where: { status: "DRAFT" }, include: { items: true }, orderBy: { createdAt: "asc" } }),
    prisma.expenseRequest.findMany({ where: { status: "SUBMITTED" }, select: { amount: true, submittedAt: true, createdAt: true }, orderBy: { createdAt: "asc" } }),
    prisma.expenseRequest.findMany({ where: { status: "APPROVED" }, select: { amount: true, createdAt: true }, orderBy: { createdAt: "asc" } }),
    prisma.supplierBill.findMany({ where: { status: { in: ["OPEN", "PARTIALLY_PAID"] } }, select: { dueDate: true, lines: { select: { amount: true } }, payments: { select: { amount: true } } }, orderBy: { dueDate: "asc" } }),
    prisma.bankStatementLine.findMany({ where: { ledgerLineId: null }, select: { amount: true, date: true }, orderBy: { date: "asc" } }),
  ]);
  const sum = (xs: { amount: unknown }[]) => xs.reduce((s, x) => s + Number(x.amount), 0);
  const billAmounts = bills.map((b) => b.lines.reduce((s, l) => s + Number(l.amount), 0) - b.payments.reduce((s, p) => s + Number(p.amount), 0));
  return [
    { key: "handover", label: "Jobs awaiting cost review", count: handover.length, amount: null, oldest: handover[0]?.updatedAt ?? null, href: "/finance/handover" },
    { key: "quotes", label: "Requests waiting for a quotation", count: noQuote.length, amount: null, oldest: noQuote[0]?.createdAt ?? null, href: "/service-requests?f=approval" },
    { key: "invoice", label: "Invoices to prepare", count: toInvoice.length, amount: null, oldest: toInvoice[0]?.completedAt ?? null, href: "/jobs?f=billing" },
    { key: "drafts", label: "Draft invoices to issue", count: drafts.length, amount: drafts.reduce((s, i) => s + invoiceGrandTotal(i), 0), oldest: drafts[0]?.createdAt ?? null, href: "/invoices?f=draft" },
    { key: "approve", label: "Expense requests to approve", count: toApprove.length, amount: sum(toApprove), oldest: toApprove[0]?.createdAt ?? null, href: "/expense-requests" },
    { key: "pay", label: "Expense requests to pay", count: toPay.length, amount: sum(toPay), oldest: toPay[0]?.createdAt ?? null, href: "/expense-requests" },
    { key: "bills", label: "Supplier payments pending", count: bills.length, amount: billAmounts.reduce((s, a) => s + a, 0), oldest: bills[0]?.dueDate ?? null, href: "/finance/bills" },
    { key: "bank", label: "Bank lines not yet matched", count: unmatched.length, amount: sum(unmatched), oldest: unmatched[0]?.date ?? null, href: "/finance/reconcile" },
  ];
}

export async function recentTransactions(p: Period, f: TxFilters) {
  const where: Prisma.LedgerTransactionWhereInput = {
    transactionDate: { gte: p.from, lt: p.to },
    ...(f.type && TX_TYPES[f.type] ? { sourceType: TX_TYPES[f.type].sources } : {}),
    ...(f.account ? { lines: { some: { account: { moneyAccount: { id: f.account } } } } } : {}),
    ...(f.method ? { lines: { some: { account: { moneyAccount: { kind: f.method as "CASH" | "BANK" | "MOBILE_MONEY" } } } } } : {}),
    ...(f.client
      ? { OR: [{ invoice: { clientId: f.client } }, { payment: { invoice: { clientId: f.client } } }, { advance: { clientId: f.client } }, { expense: { clientId: f.client } }] }
      : {}),
  };
  const rows = await prisma.ledgerTransaction.findMany({
    where,
    orderBy: [{ transactionDate: "desc" }, { createdAt: "desc" }],
    take: 15,
    select: {
      id: true,
      transactionDate: true,
      memo: true,
      sourceType: true,
      lines: { select: { direction: true, amount: true, account: { select: { moneyAccount: { select: { name: true, kind: true } } } } } },
      invoice: { select: { id: true, invoiceNumber: true, client: { select: { name: true } } } },
      payment: { select: { reference: true, method: true, invoice: { select: { id: true, invoiceNumber: true, client: { select: { name: true } } } } } },
      advance: { select: { advanceNumber: true, client: { select: { name: true } } } },
      expense: { select: { id: true, expenseNumber: true, vendor: { select: { name: true } }, client: { select: { name: true } } } },
      expenseRequest: { select: { id: true, requestNumber: true, requestedBy: { select: { name: true } } } },
      supplierPayment: { select: { bill: { select: { billNumber: true, vendor: { select: { name: true } } } } } },
    },
  });
  return rows.map((t) => {
    const amount = t.lines.filter((l) => l.direction === "DEBIT").reduce((s, l) => s + Number(l.amount), 0);
    const money = t.lines.find((l) => l.account.moneyAccount)?.account.moneyAccount ?? null;
    const ref =
      t.payment?.reference || t.payment?.invoice.invoiceNumber || t.invoice?.invoiceNumber || t.expenseRequest?.requestNumber || t.expense?.expenseNumber || t.supplierPayment?.bill.billNumber || t.advance?.advanceNumber || "—";
    const party = t.invoice?.client.name ?? t.payment?.invoice.client.name ?? t.advance?.client.name ?? t.supplierPayment?.bill.vendor.name ?? t.expense?.vendor?.name ?? t.expense?.client?.name ?? t.expenseRequest?.requestedBy.name ?? "—";
    const href = t.invoice ? `/invoices/${t.invoice.id}` : t.payment ? `/invoices/${t.payment.invoice.id}` : t.expenseRequest ? `/expense-requests/${t.expenseRequest.id}` : t.expense ? `/expenses/${t.expense.id}` : "/accounting";
    const method = money ? `${money.kind === "MOBILE_MONEY" ? "Mobile money" : money.kind === "CASH" ? "Cash" : "Bank"} · ${money.name}` : "—";
    const reversal = t.sourceType.endsWith("REVERSAL");
    return { id: t.id, date: t.transactionDate, ref, party, description: t.memo, type: TYPE_OF[t.sourceType] ?? t.sourceType, amount, method, status: reversal ? "Reversed" : "Posted", href };
  });
}
