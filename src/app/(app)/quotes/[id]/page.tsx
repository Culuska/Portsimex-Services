import { hasPermission } from "@/lib/permission-catalog";
import { requirePermission } from "@/lib/session";
import { isSuperAdmin } from "@/lib/roles";
import Link from "next/link";
import { notFound } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { Badge, Card, PageHeader } from "@/components/ui";
import { formatCurrency, formatDate } from "@/lib/format";
import { invoiceTotal } from "@/lib/invoices";
import { SERVICE_TYPE_LABELS } from "@/lib/services";
import {
  addQuoteVariationAction,
  approveQuotePricingAction,
  convertQuoteToInvoiceAction,
  decideQuoteVariationAction,
  deleteDraftQuoteAction,
  quoteMoveAction,
} from "../actions";
import ActionForm from "@/components/ActionForm";
import { fieldClass } from "@/components/field-class";
import { discountedLines, quoteTotal, type QuoteStatus } from "@/lib/agreement-rules";
const TYPE_LABELS: Record<string, string> = {
  IMPORT: "Import",
  EXPORT: "Export",
  TRANSSHIPMENT: "Transshipment",
  DOMESTIC: "Domestic",
  CUSTOMS_CLEARANCE: "Customs clearance",
};

export default async function QuoteDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const [session, quote] = await Promise.all([
    requirePermission("quotes.manage"),
    prisma.quote.findUnique({
      where: { id },
      include: {
        client: true,
        shipment: true,
        items: { include: { rate: { select: { unit: true } } } },
        invoice: true,
        serviceRequest: true,
        createdBy: { select: { name: true } },
        acceptedBy: { select: { name: true } },
        pricingApprovedBy: { select: { name: true } },
        variations: { orderBy: { number: "asc" }, include: { items: true, createdBy: { select: { name: true } }, decidedBy: { select: { name: true } } } },
      },
    }),
  ]);

  if (!quote) notFound();

  const isAdmin = hasPermission(session.grant, "requests.approve");
  const baseItems = quote.items.filter((i) => !i.variationId);
  const variationStatus = new Map(quote.variations.map((v) => [v.id, v.status]));
  const total = quoteTotal(quote.items.map((i) => ({ quantity: Number(i.quantity), unitPrice: Number(i.unitPrice), variationStatus: i.variationId ? (variationStatus.get(i.variationId) ?? null) : null })));
  const baseTotal = invoiceTotal(baseItems);
  const status = quote.status as QuoteStatus;
  const discounts = discountedLines(baseItems.map((i) => ({ description: i.description, unitPrice: Number(i.unitPrice), agreedPrice: i.agreedPrice === null ? null : Number(i.agreedPrice) })));
  const canAuthorize = hasPermission(session.grant, "payments.authorize");
  const open = status === "DRAFT" || status === "SENT";
  const boundConvert = convertQuoteToInvoiceAction.bind(null, quote.id);
  const boundDelete = deleteDraftQuoteAction.bind(null, quote.id);

  return (
    <div>
      <PageHeader
        title={quote.quoteNumber}
        description={`${quote.client.name} · ${TYPE_LABELS[quote.type] ?? quote.type}${quote.shipment ? ` · ${quote.shipment.reference}` : ""}`}
        action={
          <div className="flex items-center gap-3">
            <Link
              href={`/quotes/${quote.id}/print`}
              target="_blank"
              className="rounded-md border border-zinc-300 dark:border-zinc-700 px-3 py-1.5 text-sm font-medium text-zinc-700 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800"
            >
              Preview / Print
            </Link>
            <Badge status={quote.status} />
          </div>
        }
      />

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <div className="flex flex-col gap-6">
          <Card>
            <div className="mb-4 flex items-center justify-between">
              <h2 className="font-semibold text-zinc-900 dark:text-zinc-50">
                Line items
              </h2>
              <p className="text-xs text-zinc-500">
                Valid until {formatDate(quote.expiryDate)}
              </p>
            </div>
            <table className="w-full text-left text-sm">
              <thead className="text-zinc-500">
                <tr>
                  <th className="py-1 font-medium">Service</th>
                  <th className="py-1 font-medium">Description</th>
                  <th className="py-1 font-medium text-right">Qty</th>
                  <th className="py-1 font-medium text-right">Unit price</th>
                  <th className="py-1 font-medium text-right">Amount</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800">
                {baseItems.map((item) => (
                  <tr key={item.id}>
                    <td className="py-2 text-zinc-500">
                      {item.serviceType ? SERVICE_TYPE_LABELS[item.serviceType] : "—"}
                    </td>
                    <td className="py-2">
                      {item.description}
                      {item.unit && <span className="text-zinc-500"> ({item.unit})</span>}
                      {item.agreedPrice !== null && (
                        <span className={`block text-xs ${Number(item.unitPrice) < Number(item.agreedPrice) ? "text-red-700 dark:text-red-400" : "text-emerald-700 dark:text-emerald-400"}`}>
                          {Number(item.unitPrice) < Number(item.agreedPrice) ? `Below the agreed rate of ${formatCurrency(item.agreedPrice.toString())}` : "Agreed rate"}
                        </span>
                      )}
                    </td>
                    <td className="py-2 text-right">{item.quantity.toString()}</td>
                    <td className="py-2 text-right">
                      {formatCurrency(item.unitPrice.toString())}
                    </td>
                    <td className="py-2 text-right">
                      {formatCurrency(Number(item.quantity) * Number(item.unitPrice))}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="mt-4 flex justify-end border-t border-zinc-100 dark:border-zinc-800 pt-3 text-sm">
              <p className="text-right font-semibold text-zinc-900 dark:text-zinc-50">
                Total: {formatCurrency(total)}
                {total !== baseTotal && <span className="block text-xs font-normal text-zinc-500">Quoted {formatCurrency(baseTotal)} + approved variations</span>}
              </p>
            </div>
            {(quote.paymentTerms || quote.includedServices || quote.excludedServices || quote.withExemption) && (
              <dl className="mt-4 grid grid-cols-1 gap-3 border-t border-zinc-100 pt-3 text-sm sm:grid-cols-2 dark:border-zinc-800">
                {quote.paymentTerms && (
                  <div className="sm:col-span-2">
                    <dt className="text-xs text-zinc-500">Payment terms</dt>
                    <dd>{quote.paymentTerms}</dd>
                  </div>
                )}
                {quote.includedServices && (
                  <div>
                    <dt className="text-xs text-zinc-500">Included</dt>
                    <dd className="whitespace-pre-line">{quote.includedServices}</dd>
                  </div>
                )}
                {quote.excludedServices && (
                  <div>
                    <dt className="text-xs text-zinc-500">Not included</dt>
                    <dd className="whitespace-pre-line">{quote.excludedServices}</dd>
                  </div>
                )}
                {quote.withExemption && (
                  <div className="sm:col-span-2">
                    <dt className="text-xs text-zinc-500">Duty exemption</dt>
                    <dd>Requested -- the customer request opens a linked exemption job (-EX).</dd>
                  </div>
                )}
              </dl>
            )}
            {quote.notes && (
              <p className="mt-4 text-sm text-zinc-500 border-t border-zinc-100 dark:border-zinc-800 pt-3">
                {quote.notes}
              </p>
            )}
          </Card>

          <Card>
            <h2 className="mb-3 font-semibold text-zinc-900 dark:text-zinc-50">Status</h2>
            <p className="mb-3 text-xs text-zinc-500">
              Drafted by {quote.createdBy?.name ?? "—"}
              {quote.sentAt ? ` · sent ${formatDate(quote.sentAt)}` : ""}
              {quote.acceptedAt ? ` · accepted ${formatDate(quote.acceptedAt)} (recorded by ${quote.acceptedBy?.name ?? "—"}: ${quote.acceptanceNote})` : ""}
            </p>
            {discounts.length > 0 && open && (
              <div className={`mb-3 rounded-md p-3 text-sm ${quote.pricingApprovedAt ? "bg-emerald-50 text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300" : "bg-red-50 text-red-800 dark:bg-red-950/40 dark:text-red-300"}`}>
                {quote.pricingApprovedAt ? (
                  <p>
                    Discount approved by {quote.pricingApprovedBy?.name ?? "—"}: {quote.pricingNote}
                  </p>
                ) : (
                  <>
                    <p className="font-medium">
                      {discounts.length} line{discounts.length === 1 ? " is" : "s are"} below the customer&apos;s agreed rate. Finance approves the discount before the quotation is sent.
                    </p>
                    {canAuthorize && quote.createdById !== session.id ? (
                      <ActionForm action={approveQuotePricingAction.bind(null, quote.id)} submitLabel="Approve the discount" className="mt-2 flex flex-col gap-2">
                        <input name="note" required minLength={3} maxLength={500} placeholder="Reason for the discount" className={fieldClass} aria-label="Reason for the discount" />
                      </ActionForm>
                    ) : null}
                  </>
                )}
              </div>
            )}
            {status === "ACCEPTED" ? (
              <p className="text-sm text-zinc-600 dark:text-zinc-400">🔒 Accepted and locked. Changes are made as variations below.</p>
            ) : open ? (
              <ActionForm action={quoteMoveAction.bind(null, quote.id)} submitLabel="Save">
                <div className="flex flex-col gap-1.5 text-sm" role="radiogroup" aria-label="What happened">
                  {status === "DRAFT" && (
                    <label className="flex items-center gap-2">
                      <input type="radio" name="move" value="send" required /> Sent to the customer
                    </label>
                  )}
                  <label className="flex items-center gap-2">
                    <input type="radio" name="move" value="accept" required /> The customer accepted
                  </label>
                  <label className="flex items-center gap-2">
                    <input type="radio" name="move" value="reject" /> The customer declined
                  </label>
                  <label className="flex items-center gap-2">
                    <input type="radio" name="move" value="expire" /> Expired
                  </label>
                </div>
                <input name="note" maxLength={500} placeholder="How it was accepted (required to accept), or a note" className={fieldClass} aria-label="Note" />
              </ActionForm>
            ) : (
              <p className="text-sm text-zinc-600 dark:text-zinc-400">This quotation is {status.toLowerCase()}.</p>
            )}
            {quote.status === "DRAFT" && isSuperAdmin(session.role) && (
              <form action={boundDelete} className="mt-3">
                <button type="submit" className="text-sm text-red-600 hover:underline">
                  Delete draft quote
                </button>
              </form>
            )}
          </Card>

          {(status === "ACCEPTED" || quote.variations.length > 0) && (
            <Card>
              <h2 className="mb-3 font-semibold text-zinc-900 dark:text-zinc-50">Variations</h2>
              {quote.variations.length === 0 && <p className="mb-3 text-sm text-zinc-500">No changes since the customer accepted.</p>}
              <ul className="mb-3 flex flex-col gap-3">
                {quote.variations.map((v) => (
                  <li key={v.id} className="rounded-md border border-zinc-200 p-3 text-sm dark:border-zinc-800">
                    <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
                      <span className="font-medium">Variation {v.number}</span>
                      <Badge status={v.status} />
                    </div>
                    <p className="text-zinc-600 dark:text-zinc-400">{v.reason}</p>
                    <ul className="mt-1">
                      {v.items.map((it) => (
                        <li key={it.id} className="flex justify-between">
                          <span>
                            {it.description} × {Number(it.quantity)}
                          </span>
                          <span>{formatCurrency(Number(it.quantity) * Number(it.unitPrice))}</span>
                        </li>
                      ))}
                    </ul>
                    <p className="mt-1 text-xs text-zinc-500">
                      Raised by {v.createdBy.name} on {formatDate(v.createdAt)}
                      {v.decidedBy ? ` · ${v.status === "APPROVED" ? "approved" : "rejected"} by ${v.decidedBy.name}${v.decisionNote ? `: ${v.decisionNote}` : ""}` : ""}
                    </p>
                    {v.status === "PENDING" && isAdmin && v.createdById !== session.id && (
                      <ActionForm action={decideQuoteVariationAction.bind(null, v.id)} submitLabel="Save decision" className="mt-2 flex flex-col gap-2">
                        <select name="decision" required defaultValue="" className={fieldClass} aria-label="Decision">
                          <option value="" disabled>
                            Decide…
                          </option>
                          <option value="approve">Approve</option>
                          <option value="reject">Reject</option>
                        </select>
                        <input name="note" maxLength={500} placeholder="Note (required to reject)" className={fieldClass} aria-label="Note" />
                      </ActionForm>
                    )}
                    {v.status === "PENDING" && v.createdById === session.id && <p className="mt-1 text-xs text-zinc-500">Another manager approves it.</p>}
                  </li>
                ))}
              </ul>
              {status === "ACCEPTED" && (
                <details>
                  <summary className="cursor-pointer text-sm font-medium text-brand-700 hover:underline dark:text-brand-300">+ Raise a variation</summary>
                  <ActionForm action={addQuoteVariationAction.bind(null, quote.id)} submitLabel="Send for approval" className="mt-2 flex flex-col gap-2">
                    <textarea name="reason" required minLength={3} maxLength={1000} rows={2} placeholder="Why the quotation changes" className={fieldClass} aria-label="Reason" />
                    {[0, 1, 2].map((n) => (
                      <div key={n} className="grid grid-cols-[1fr_5rem_7rem] gap-2">
                        <input name="vDescription" placeholder={n === 0 ? "Line, e.g. Extra storage days" : "Another line (optional)"} className={fieldClass} aria-label={`Variation line ${n + 1}`} />
                        <input name="vQuantity" type="number" min="0.01" step="0.01" defaultValue="1" className={fieldClass} aria-label={`Variation line ${n + 1} quantity`} />
                        <input name="vUnitPrice" type="number" step="0.01" placeholder="Price" className={fieldClass} aria-label={`Variation line ${n + 1} price`} />
                      </div>
                    ))}
                    <p className="text-xs text-zinc-500">A negative price reduces the total.</p>
                  </ActionForm>
                </details>
              )}
            </Card>
          )}
        </div>

        <div className="flex flex-col gap-6">
          <Card>
            <h2 className="mb-3 font-semibold text-zinc-900 dark:text-zinc-50">Service request &amp; jobs</h2>
            {quote.serviceRequest ? (
              <div>
                <p className="text-sm text-zinc-500">{quote.serviceRequest.status === "QUOTED" ? (quote.status === "ACCEPTED" ? "Accepted -- approve the request to open the work:" : "Answers the customer's request") : "Request"}</p>
                <Link href={`/service-requests/${quote.serviceRequest.id}`} className="text-sm font-medium text-zinc-900 hover:underline dark:text-zinc-50">
                  {quote.serviceRequest.requestNumber}
                </Link>
              </div>
            ) : quote.status === "ACCEPTED" ? (
              <>
                <p className="mb-3 text-sm text-zinc-500">
                  Accepted quotation &rarr; service request &rarr; one job per service, each with its own workflow, documents and costs.
                </p>
                <Link
                  href={`/service-requests/new?quoteId=${quote.id}`}
                  className="inline-block rounded-md bg-brand-600 px-4 py-2 text-sm font-medium text-white hover:bg-brand-700"
                >
                  Create service request
                </Link>
              </>
            ) : (
              <p className="text-sm text-zinc-500">Once the client accepts this quotation it becomes a service request and its jobs.</p>
            )}
          </Card>

          <Card>
            <h2 className="mb-3 font-semibold text-zinc-900 dark:text-zinc-50">Shipment</h2>
            {quote.shipment ? (
              <div>
                <p className="text-sm text-zinc-500">Operational job started as</p>
                <Link
                  href={`/shipments/${quote.shipment.id}`}
                  className="text-sm font-medium text-zinc-900 hover:underline dark:text-zinc-50"
                >
                  {quote.shipment.reference}
                </Link>
              </div>
            ) : quote.status === "ACCEPTED" ? (
              <>
                <p className="mb-3 text-sm text-zinc-500">
                  The shipment will use {quote.quoteNumber} as its tracking reference.
                </p>
                {isAdmin ? (
                  <Link
                    href={`/shipments/new?quoteId=${quote.id}`}
                    className="inline-block rounded-md bg-brand-600 px-4 py-2 text-sm font-medium text-white hover:bg-brand-700"
                  >
                    Start shipment
                  </Link>
                ) : (
                  <p className="text-sm text-zinc-500">
                    Waiting on an admin to approve and start the shipment.
                  </p>
                )}
              </>
            ) : (
              <p className="text-sm text-zinc-500">
                Mark this quote as Accepted, then an admin can start the operational shipment.
              </p>
            )}
          </Card>

          <Card>
            <h2 className="mb-3 font-semibold text-zinc-900 dark:text-zinc-50">
              Convert to invoice
            </h2>
            {quote.invoice ? (
              <div>
                <p className="text-sm text-zinc-500">Already converted to</p>
                <Link
                  href={`/invoices/${quote.invoice.id}`}
                  className="text-sm font-medium text-zinc-900 hover:underline dark:text-zinc-50"
                >
                  {quote.invoice.invoiceNumber}
                </Link>
              </div>
            ) : quote.status === "ACCEPTED" ? (
              <form action={boundConvert}>
                <button
                  type="submit"
                  className="rounded-md bg-brand-600 px-4 py-2 text-sm font-medium text-white hover:bg-brand-700"
                >
                  Create invoice from this quote
                </button>
              </form>
            ) : (
              <p className="text-sm text-zinc-500">
                Mark this quote as Accepted to convert it into an invoice.
              </p>
            )}
          </Card>
        </div>
      </div>
    </div>
  );
}
