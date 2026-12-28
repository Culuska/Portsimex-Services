import Link from "next/link";
import { prisma } from "@/lib/prisma";
import { requirePermission } from "@/lib/session";
import type { Prisma } from "@/generated/prisma/client";
import { formatCurrency, formatDate } from "@/lib/format";
import { periodOf, RANGES } from "@/lib/dashboard/finance";
import { DashHeader, Empty, Panel, Pill } from "@/components/dashboard/kit";

export const dynamic = "force-dynamic";

const METHOD: Record<string, string> = { BANK_TRANSFER: "Bank transfer", CASH: "Cash", CHECK: "Cheque", CARD: "Card", MOBILE_MONEY: "Mobile money (EVC)", OTHER: "Other", ADVANCE: "From customer credit" };
const field = "rounded-lg border border-zinc-300 bg-white px-2.5 py-1.5 text-sm dark:border-zinc-700 dark:bg-zinc-900";

// Customer payments: every payment recorded against an invoice, newest first.
// Payments settled from a customer's credit are listed but are not new money.
export default async function CustomerPaymentsPage({ searchParams }: { searchParams: Promise<{ range?: string; method?: string; client?: string; q?: string }> }) {
  await requirePermission("invoices.view", "payments.record", "finance.view");
  const sp = await searchParams;
  const all = sp.range === "all";
  const p = periodOf(all ? undefined : sp.range);
  const q = sp.q?.trim();
  const where: Prisma.PaymentWhereInput = {
    ...(all ? {} : { paidAt: { gte: p.from, lt: p.to } }),
    ...(sp.method && METHOD[sp.method] ? { method: sp.method as Prisma.PaymentWhereInput["method"] } : {}),
    ...(sp.client ? { invoice: { clientId: sp.client } } : {}),
    ...(q ? { OR: [{ reference: { contains: q, mode: "insensitive" } }, { invoice: { invoiceNumber: { contains: q, mode: "insensitive" } } }, { invoice: { client: { name: { contains: q, mode: "insensitive" } } } }] } : {}),
  };
  const [payments, clients] = await Promise.all([
    prisma.payment.findMany({
      where,
      orderBy: [{ paidAt: "desc" }, { createdAt: "desc" }],
      take: 300,
      select: {
        id: true,
        amount: true,
        method: true,
        reference: true,
        paidAt: true,
        advanceId: true,
        moneyAccount: { select: { name: true } },
        invoice: { select: { id: true, invoiceNumber: true, status: true, client: { select: { id: true, name: true } } } },
      },
    }),
    prisma.client.findMany({ orderBy: { name: "asc" }, select: { id: true, name: true } }),
  ]);
  const fresh = payments.filter((x) => !x.advanceId && x.invoice.status !== "CANCELLED");
  const received = fresh.reduce((s, x) => s + Number(x.amount), 0);
  const fromCredit = payments.filter((x) => x.advanceId).reduce((s, x) => s + Number(x.amount), 0);
  const range = all ? "all" : p.key;

  return (
    <div>
      <DashHeader title="Customer payments" subtitle={`${all ? "All time" : `${p.label} (${formatDate(p.from)} – ${formatDate(new Date(p.to.getTime() - 1))})`} · ${formatCurrency(received)} received in ${fresh.length} payment${fresh.length === 1 ? "" : "s"}${fromCredit > 0.005 ? ` · ${formatCurrency(fromCredit)} settled from customer credit` : ""}`} />

      <form className="mb-4 flex flex-wrap items-center gap-2" aria-label="Filter payments">
        <select name="range" defaultValue={range} className={field} aria-label="Period">
          {RANGES.map((r) => (
            <option key={r.key} value={r.key}>
              {r.label}
            </option>
          ))}
          <option value="all">All time</option>
        </select>
        <select name="client" defaultValue={sp.client ?? ""} className={field} aria-label="Customer">
          <option value="">All customers</option>
          {clients.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
        <select name="method" defaultValue={sp.method ?? ""} className={field} aria-label="Payment method">
          <option value="">Any method</option>
          {Object.entries(METHOD).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </select>
        <input name="q" defaultValue={q ?? ""} placeholder="Reference, invoice or customer" aria-label="Search" className={`${field} w-56`} />
        <button type="submit" className="rounded-lg bg-brand-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-brand-700">
          Filter
        </button>
        {(sp.client || sp.method || q || sp.range) && (
          <Link href="/finance/payments" className="text-sm text-zinc-500 hover:underline">
            Clear
          </Link>
        )}
      </form>

      <Panel title="Payments received" icon="cash" right={<span className="text-xs text-zinc-500">To record a payment, open the unpaid invoice.</span>}>
        {payments.length === 0 ? (
          <Empty>No payments {all ? "recorded yet" : "in this period"}.</Empty>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[820px] text-sm">
              <thead className="border-b border-zinc-200 dark:border-zinc-800">
                <tr className="text-left text-xs font-semibold uppercase tracking-wide text-zinc-500">
                  <th className="px-4 py-2.5">Date</th>
                  <th className="px-4 py-2.5">Customer</th>
                  <th className="px-4 py-2.5">Invoice</th>
                  <th className="px-4 py-2.5">Reference</th>
                  <th className="px-4 py-2.5">Method</th>
                  <th className="px-4 py-2.5">Into account</th>
                  <th className="px-4 py-2.5 text-right">Amount</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800">
                {payments.map((x) => (
                  <tr key={x.id} className="hover:bg-zinc-50 dark:hover:bg-zinc-900/40">
                    <td className="whitespace-nowrap px-4 py-2.5 text-zinc-600 dark:text-zinc-400">{formatDate(x.paidAt)}</td>
                    <td className="px-4 py-2.5 text-zinc-900 dark:text-zinc-50">{x.invoice.client.name}</td>
                    <td className="whitespace-nowrap px-4 py-2.5">
                      <Link href={`/invoices/${x.invoice.id}`} className="text-brand-700 hover:underline dark:text-brand-300">
                        {x.invoice.invoiceNumber}
                      </Link>
                      {x.invoice.status === "CANCELLED" && <span className="ml-2"><Pill tone="red">Invoice cancelled</Pill></span>}
                    </td>
                    <td className="px-4 py-2.5 text-zinc-700 dark:text-zinc-300">{x.reference || "—"}</td>
                    <td className="px-4 py-2.5">{x.advanceId ? <Pill tone="violet">{METHOD.ADVANCE}</Pill> : <span className="text-zinc-700 dark:text-zinc-300">{METHOD[x.method] ?? x.method}</span>}</td>
                    <td className="px-4 py-2.5 text-zinc-600 dark:text-zinc-400">{x.moneyAccount?.name ?? "—"}</td>
                    <td className="whitespace-nowrap px-4 py-2.5 text-right font-medium tabular-nums text-zinc-900 dark:text-zinc-50">{formatCurrency(Number(x.amount))}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {payments.length === 300 && <p className="border-t border-zinc-100 px-4 py-2 text-xs text-zinc-500 dark:border-zinc-800">Showing the latest 300 -- narrow the period or filters to see older ones.</p>}
          </div>
        )}
      </Panel>
    </div>
  );
}
