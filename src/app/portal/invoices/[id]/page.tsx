import Link from "next/link";
import { notFound } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { requireCustomer } from "@/lib/session";
import { formatCurrency, formatDate } from "@/lib/format";
import { invoiceBalance, invoicePaid, invoiceTotals } from "@/lib/invoices";
import { SERVICE_TYPE_LABELS } from "@/lib/services";
import { VISIBLE_INVOICE } from "@/lib/portal";
import DocumentPreview from "@/components/DocumentPreview";

export default async function PortalInvoice({ params }: { params: Promise<{ id: string }> }) {
  const me = await requireCustomer();
  const { id } = await params;
  // Only this customer's own issued invoices.
  const invoice = await prisma.invoice.findFirst({ where: { id, clientId: me.clientId, ...VISIBLE_INVOICE }, include: { client: true, items: true, payments: true } });
  if (!invoice) notFound();
  const paid = invoicePaid(invoice.payments);
  const balance = invoiceBalance(invoice);
  const t = invoiceTotals(invoice);
  return (
    <div>
      <p className="mb-3 text-sm print:hidden">
        <Link href="/portal/invoices" className="text-brand-700 hover:underline dark:text-brand-300">
          ← All invoices
        </Link>
      </p>
      <DocumentPreview
        docType="TAX INVOICE"
        number={invoice.invoiceNumber}
        issueDate={invoice.issueDate}
        secondDateLabel="Due date"
        secondDate={invoice.dueDate}
        clientName={invoice.client.name}
        clientAddress={invoice.client.address}
        clientEmail={invoice.client.email}
        items={invoice.items.map((item) => ({ id: item.id, serviceLabel: item.serviceType ? SERVICE_TYPE_LABELS[item.serviceType] : null, description: item.description, quantity: item.quantity.toString(), unitPrice: item.unitPrice.toString() }))}
        notes={invoice.notes}
        adjustments={[
          { label: "Discount", amount: -t.discount },
          { label: `Tax (${t.taxRate}%)`, amount: t.tax },
        ]}
        grandTotal={t.total}
        extraTotals={paid > 0 ? [{ label: "Paid", value: formatCurrency(paid) }, { label: "Balance due", value: formatCurrency(Math.max(balance, 0)) }] : undefined}
      />
      {invoice.payments.length > 0 && (
        <div className="mx-auto mt-6 max-w-3xl rounded-lg border border-zinc-200 bg-white p-4 text-sm print:hidden dark:border-zinc-800 dark:bg-zinc-950">
          <h2 className="mb-2 font-semibold">Payments received</h2>
          <ul className="divide-y divide-zinc-100 dark:divide-zinc-800">
            {invoice.payments.map((p) => (
              <li key={p.id} className="flex justify-between py-1.5">
                <span>
                  {formatDate(p.paidAt)} · {p.method.toLowerCase().replace(/_/g, " ")}
                </span>
                <span className="font-medium">{formatCurrency(p.amount.toString())}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
