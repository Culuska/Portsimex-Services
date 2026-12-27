import Link from "next/link";
import { prisma } from "@/lib/prisma";
import { requireCustomer } from "@/lib/session";
import { Card, PageHeader, StatCard } from "@/components/ui";
import { formatCurrency, formatDate } from "@/lib/format";
import { customerInvoices, VISIBLE_QUOTE } from "@/lib/portal";

export default async function PortalOverview() {
  const me = await requireCustomer();
  const [openJobs, toAnswer, invoices] = await Promise.all([
    prisma.job.count({ where: { clientId: me.clientId, status: { in: ["OPEN", "IN_PROGRESS", "WAITING"] } } }),
    prisma.quote.count({ where: { clientId: me.clientId, ...VISIBLE_QUOTE, status: "SENT" } }),
    customerInvoices(me.clientId),
  ]);
  const today = new Date();
  const due = invoices.reduce((s, i) => s + Math.max(0, i.due), 0);
  const overdue = invoices.filter((i) => i.due > 0 && i.dueDate < today).reduce((s, i) => s + i.due, 0);
  // Invoiced per month, last six months.
  const months = Array.from({ length: 6 }, (_, k) => {
    const d = new Date(today.getFullYear(), today.getMonth() - 5 + k, 1);
    const next = new Date(d.getFullYear(), d.getMonth() + 1, 1);
    return { label: d.toLocaleString("en-US", { month: "short" }), total: invoices.filter((i) => i.issueDate >= d && i.issueDate < next).reduce((s, i) => s + i.total, 0) };
  });
  const max = Math.max(1, ...months.map((m) => m.total));
  const payments = invoices
    .flatMap((i) => i.payments.map((p) => ({ invoice: i.number, amount: Number(p.amount), paidAt: p.paidAt })))
    .sort((a, b) => b.paidAt.getTime() - a.paidAt.getTime())
    .slice(0, 5);
  return (
    <div>
      <PageHeader title={`Welcome, ${me.name}`} description="Your requests, quotations, jobs and invoices with Portsimex Services." action={<Link href="/portal/requests#new" className="rounded-md bg-brand-600 px-4 py-2 text-sm font-medium text-white hover:bg-brand-700">+ New request</Link>} />
      <div className="mb-6 grid grid-cols-2 gap-3 sm:grid-cols-4">
        <StatCard label="Jobs in progress" value={String(openJobs)} />
        <StatCard label="Quotations to answer" value={String(toAnswer)} />
        <StatCard label="Amount due" value={formatCurrency(due)} />
        <StatCard label="Overdue" value={formatCurrency(overdue)} />
      </div>
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <Card>
          <h2 className="mb-4 font-semibold text-zinc-900 dark:text-zinc-50">Invoiced per month</h2>
          <div className="flex h-40 items-end gap-3" role="img" aria-label="Invoiced per month, last six months">
            {months.map((m) => (
              <div key={m.label} className="flex flex-1 flex-col items-center gap-1">
                <span className="text-[11px] text-zinc-500">{m.total ? formatCurrency(m.total) : ""}</span>
                <div className="w-full rounded-t bg-brand-500" style={{ height: `${Math.max(2, (m.total / max) * 120)}px` }} />
                <span className="text-xs text-zinc-500">{m.label}</span>
              </div>
            ))}
          </div>
        </Card>
        <Card>
          <h2 className="mb-3 font-semibold text-zinc-900 dark:text-zinc-50">Latest payments received</h2>
          {payments.length === 0 ? (
            <p className="text-sm text-zinc-500">No payments yet.</p>
          ) : (
            <ul className="divide-y divide-zinc-100 text-sm dark:divide-zinc-800">
              {payments.map((p, i) => (
                <li key={i} className="flex justify-between py-2">
                  <span>
                    {formatDate(p.paidAt)} · {p.invoice}
                  </span>
                  <span className="font-medium">{formatCurrency(p.amount)}</span>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </div>
  );
}
