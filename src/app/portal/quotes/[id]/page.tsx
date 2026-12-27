import { notFound } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { requireCustomer } from "@/lib/session";
import { Badge, Card, PageHeader } from "@/components/ui";
import ActionForm from "@/components/ActionForm";
import { fieldClass } from "@/components/field-class";
import { formatCurrency, formatDate } from "@/lib/format";
import { quoteTotal } from "@/lib/agreement-rules";
import { VISIBLE_QUOTE } from "@/lib/portal";
import { acceptPortalQuoteAction, declinePortalQuoteAction } from "../../actions";

export default async function PortalQuote({ params }: { params: Promise<{ id: string }> }) {
  const me = await requireCustomer();
  const { id } = await params;
  // Only this customer's own, sent quotations.
  const q = await prisma.quote.findFirst({
    where: { id, clientId: me.clientId, ...VISIBLE_QUOTE },
    include: { items: { include: { variation: { select: { status: true, number: true } } } } },
  });
  if (!q) notFound();
  // The quotation as agreed: its own lines plus approved variations (never internal prices or notes).
  const items = q.items.filter((i) => !i.variation || i.variation.status === "APPROVED");
  const total = quoteTotal(items.map((i) => ({ quantity: Number(i.quantity), unitPrice: Number(i.unitPrice), variationStatus: i.variation?.status ?? null })));
  const expired = !!q.expiryDate && q.expiryDate < new Date(new Date().toISOString().slice(0, 10));
  return (
    <div className="mx-auto max-w-3xl">
      <PageHeader title={q.quoteNumber} description={`Issued ${formatDate(q.issueDate)} · valid until ${formatDate(q.expiryDate)}`} action={<Badge status={q.status} />} />
      <Card className="mb-6">
        <table className="w-full text-left text-sm">
          <thead className="text-xs text-zinc-500">
            <tr>
              <th className="py-1.5 font-medium">Description</th>
              <th className="py-1.5 text-right font-medium">Qty</th>
              <th className="py-1.5 text-right font-medium">Unit price</th>
              <th className="py-1.5 text-right font-medium">Amount</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800">
            {items.map((i) => (
              <tr key={i.id}>
                <td className="py-2">
                  {i.description}
                  {i.unit ? <span className="text-zinc-500"> ({i.unit})</span> : null}
                  {i.variation ? <span className="block text-xs text-zinc-500">Change {i.variation.number}</span> : null}
                </td>
                <td className="py-2 text-right">{Number(i.quantity)}</td>
                <td className="py-2 text-right">{formatCurrency(i.unitPrice.toString())}</td>
                <td className="py-2 text-right">{formatCurrency(Number(i.quantity) * Number(i.unitPrice))}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <td colSpan={3} className="pt-3 text-right font-semibold">
                Total
              </td>
              <td className="pt-3 text-right font-semibold">{formatCurrency(total)}</td>
            </tr>
          </tfoot>
        </table>
        <dl className="mt-4 grid grid-cols-1 gap-3 border-t border-zinc-100 pt-3 text-sm sm:grid-cols-2 dark:border-zinc-800">
          {q.paymentTerms && (
            <div className="sm:col-span-2">
              <dt className="text-xs text-zinc-500">Payment terms</dt>
              <dd>{q.paymentTerms}</dd>
            </div>
          )}
          {q.includedServices && (
            <div>
              <dt className="text-xs text-zinc-500">Included</dt>
              <dd className="whitespace-pre-line">{q.includedServices}</dd>
            </div>
          )}
          {q.excludedServices && (
            <div>
              <dt className="text-xs text-zinc-500">Not included</dt>
              <dd className="whitespace-pre-line">{q.excludedServices}</dd>
            </div>
          )}
          {q.withExemption && (
            <div className="sm:col-span-2">
              <dt className="text-xs text-zinc-500">Duty exemption</dt>
              <dd>Portsimex also processes the duty exemption.</dd>
            </div>
          )}
        </dl>
      </Card>
      {q.status === "SENT" && !expired ? (
        <Card>
          <h2 className="mb-3 font-semibold text-zinc-900 dark:text-zinc-50">Your answer</h2>
          <div className="flex flex-col gap-4 sm:flex-row sm:items-start">
            <ActionForm action={acceptPortalQuoteAction.bind(null, q.id)} submitLabel={`Accept -- ${formatCurrency(total)}`} confirmMessage={`Accept quotation ${q.quoteNumber} for ${formatCurrency(total)}?`} buttonClassName="rounded-md bg-emerald-600 px-4 py-2 text-sm font-medium text-white hover:bg-emerald-700" />
            <details className="flex-1">
              <summary className="cursor-pointer text-sm text-red-700 hover:underline">Decline…</summary>
              <ActionForm action={declinePortalQuoteAction.bind(null, q.id)} submitLabel="Decline quotation" className="mt-2 flex flex-col gap-2">
                <input name="reason" required minLength={3} maxLength={500} placeholder="Why? (price, timing, no longer needed…)" className={fieldClass} aria-label="Reason" />
              </ActionForm>
            </details>
          </div>
        </Card>
      ) : (
        <p className="text-sm text-zinc-600 dark:text-zinc-400">
          {/* Plain wording only: notes staff recorded stay internal. */}
          {q.status === "SENT" && expired
            ? "This quotation has expired -- please ask Portsimex for a new one."
            : q.status === "ACCEPTED"
              ? `Accepted on ${formatDate(q.acceptedAt)}. Thank you.`
              : q.status === "REJECTED"
                ? "This quotation was declined."
                : `This quotation is ${q.status.toLowerCase()}.`}
        </p>
      )}
    </div>
  );
}
