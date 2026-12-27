import Link from "next/link";
import { requireCustomer } from "@/lib/session";
import { Badge, Card, EmptyState, PageHeader, StatCard } from "@/components/ui";
import { formatCurrency, formatDate } from "@/lib/format";
import { customerInvoices } from "@/lib/portal";

export default async function PortalInvoices() {
  const me = await requireCustomer();
  const invoices = await customerInvoices(me.clientId);
  const today = new Date();
  const due = invoices.reduce((s, i) => s + Math.max(0, i.due), 0);
  const paid = invoices.reduce((s, i) => s + i.paid, 0);
  return (
    <div>
      <PageHeader title="Invoices" description="Invoices Portsimex has issued to you, what you have paid and what is still due." />
      <div className="mb-6 grid grid-cols-2 gap-3 sm:grid-cols-3">
        <StatCard label="Balance due" value={formatCurrency(due)} />
        <StatCard label="Paid so far" value={formatCurrency(paid)} />
        <StatCard label="Invoices" value={String(invoices.length)} />
      </div>
      {invoices.length === 0 ? (
        <EmptyState message="No invoices yet." />
      ) : (
        <Card className="overflow-x-auto p-0">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-zinc-200 text-zinc-500 dark:border-zinc-800">
              <tr>
                <th className="px-4 py-3 font-medium">Invoice</th>
                <th className="hidden sm:table-cell px-4 py-3 font-medium">Issued</th>
                <th className="hidden sm:table-cell px-4 py-3 font-medium">Due</th>
                <th className="hidden sm:table-cell px-4 py-3 text-right font-medium">Total</th>
                <th className="px-4 py-3 text-right font-medium">Still to pay</th>
                <th className="px-4 py-3 font-medium">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800">
              {invoices.map((i) => (
                <tr key={i.id}>
                  <td className="px-4 py-3">
                    <Link href={`/portal/invoices/${i.id}`} className="font-medium text-brand-700 hover:underline dark:text-brand-300">
                      {i.number}
                    </Link>
                  </td>
                  <td className="hidden sm:table-cell px-4 py-3 text-zinc-600 dark:text-zinc-400">{formatDate(i.issueDate)}</td>
                  <td className={`px-4 py-3 ${i.due > 0 && i.dueDate < today ? "font-medium text-red-700" : "text-zinc-600 dark:text-zinc-400"}`}>{formatDate(i.dueDate)}</td>
                  <td className="hidden sm:table-cell px-4 py-3 text-right">{formatCurrency(i.total)}</td>
                  <td className="hidden sm:table-cell px-4 py-3 text-right font-medium">{formatCurrency(Math.max(0, i.due))}</td>
                  <td className="px-4 py-3">
                    <Badge status={i.due <= 0 ? "PAID" : i.dueDate < today ? "OVERDUE" : i.status} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}
    </div>
  );
}
