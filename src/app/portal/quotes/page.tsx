import Link from "next/link";
import { prisma } from "@/lib/prisma";
import { requireCustomer } from "@/lib/session";
import { Badge, Card, EmptyState, PageHeader } from "@/components/ui";
import { formatCurrency, formatDate } from "@/lib/format";
import { quoteTotal } from "@/lib/agreement-rules";
import { VISIBLE_QUOTE } from "@/lib/portal";

export default async function PortalQuotes() {
  const me = await requireCustomer();
  const quotes = await prisma.quote.findMany({
    where: { clientId: me.clientId, ...VISIBLE_QUOTE },
    orderBy: { issueDate: "desc" },
    include: { items: { include: { variation: { select: { status: true } } } } },
  });
  return (
    <div>
      <PageHeader title="Quotations" description="Prices Portsimex has sent you. Accept or decline them here." />
      {quotes.length === 0 ? (
        <EmptyState message="No quotations yet." />
      ) : (
        <Card className="overflow-x-auto p-0">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-zinc-200 text-zinc-500 dark:border-zinc-800">
              <tr>
                <th className="px-4 py-3 font-medium">Quotation</th>
                <th className="hidden sm:table-cell px-4 py-3 font-medium">Date</th>
                <th className="hidden sm:table-cell px-4 py-3 font-medium">Valid until</th>
                <th className="px-4 py-3 text-right font-medium">Total</th>
                <th className="px-4 py-3 font-medium">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800">
              {quotes.map((q) => (
                <tr key={q.id}>
                  <td className="px-4 py-3">
                    <Link href={`/portal/quotes/${q.id}`} className="font-medium text-brand-700 hover:underline dark:text-brand-300">
                      {q.quoteNumber}
                    </Link>
                  </td>
                  <td className="hidden sm:table-cell px-4 py-3 text-zinc-600 dark:text-zinc-400">{formatDate(q.issueDate)}</td>
                  <td className="hidden sm:table-cell px-4 py-3 text-zinc-600 dark:text-zinc-400">{formatDate(q.expiryDate)}</td>
                  <td className="px-4 py-3 text-right font-medium">
                    {formatCurrency(quoteTotal(q.items.map((i) => ({ quantity: Number(i.quantity), unitPrice: Number(i.unitPrice), variationStatus: i.variation?.status ?? null }))))}
                  </td>
                  <td className="px-4 py-3">{q.status === "SENT" ? <span className="rounded-full bg-amber-100 px-2.5 py-0.5 text-xs font-medium text-amber-800">Waiting for your answer</span> : <Badge status={q.status} />}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}
    </div>
  );
}
