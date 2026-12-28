import { requirePermission } from "@/lib/session";
import { prisma } from "@/lib/prisma";
import { attributableJobs } from "@/lib/jobs";
import { PageHeader } from "@/components/ui";
import InvoiceForm from "../InvoiceForm";

export default async function NewInvoicePage({
  searchParams,
}: {
  searchParams: Promise<{ shipmentId?: string }>;
}) {
  await requirePermission("invoices.manage");
  const { shipmentId } = await searchParams;
  const [clients, shipments, inProcessQuotes, jobs] = await Promise.all([
    prisma.client.findMany({ orderBy: { name: "asc" }, select: { id: true, name: true } }),
    prisma.shipment.findMany({
      orderBy: { createdAt: "desc" },
      select: { id: true, reference: true, clientId: true },
    }),
    // Accepted quotes not yet converted to an invoice -- offered as a
    // one-click alternative to building the invoice from scratch (see
    // convertQuoteToInvoiceAction, reused as-is below).
    prisma.quote.findMany({
      // Only quotations with no job opened from them (e.g. a deposit billed up front).
      where: { status: "ACCEPTED", invoice: null, OR: [{ serviceRequest: null }, { serviceRequest: { jobs: { none: { status: { not: "CANCELLED" } } } } }] },
      include: { items: true },
      orderBy: { issueDate: "desc" },
    }),
    // Only jobs Finance has accepted can carry invoice lines.
    attributableJobs(prisma).then(async (all) => {
      const ok = new Set((await prisma.job.findMany({ where: { id: { in: all.map((j) => j.id) }, financeStatus: "ACCEPTED" }, select: { id: true } })).map((j) => j.id));
      return all.filter((j) => ok.has(j.id));
    }),
  ]);

  return (
    <div>
      <PageHeader
        title="New invoice"
        description={`An invoice number (INV-${new Date().getFullYear()}-XXXX) is assigned automatically when you save -- no need to enter one.`}
      />
      <InvoiceForm
        clients={clients}
        shipments={shipments}
        defaultShipmentId={shipmentId}
        jobs={jobs.map((j) => ({ ...j, label: j.label.split(" -- ").filter((_, i) => i !== 1).join(" -- ") }))}
        inProcessQuotes={inProcessQuotes.map((q) => ({
          id: q.id,
          quoteNumber: q.quoteNumber,
          clientId: q.clientId,
          total: q.items.reduce((sum, i) => sum + Number(i.quantity) * Number(i.unitPrice), 0),
        }))}
      />
    </div>
  );
}
