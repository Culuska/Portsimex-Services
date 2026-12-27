import { notFound } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { requirePermission } from "@/lib/session";
import { SERVICE_TYPE_LABELS } from "@/lib/services";
import DocumentPreview from "@/components/DocumentPreview";

export default async function QuotePrintPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  await requirePermission("quotes.manage");
  const { id } = await params;
  const quote = await prisma.quote.findUnique({
    where: { id },
    include: { client: true, items: { include: { variation: { select: { status: true, number: true } } } } },
  });

  if (!quote) notFound();

  return (
    <div className="min-h-screen bg-zinc-100 py-8 print:bg-white print:py-0">
      <DocumentPreview
        docType="QUOTATION"
        number={quote.quoteNumber}
        issueDate={quote.issueDate}
        secondDateLabel="Valid until"
        secondDate={quote.expiryDate}
        clientName={quote.client.name}
        clientAddress={quote.client.address}
        clientEmail={quote.client.email}
        // The quotation as agreed: its own lines plus approved variations.
        items={quote.items.filter((item) => !item.variation || item.variation.status === "APPROVED").map((item) => ({
          id: item.id,
          serviceLabel: item.serviceType ? SERVICE_TYPE_LABELS[item.serviceType] : null,
          description: `${item.description}${item.unit ? ` (${item.unit})` : ""}${item.variation ? ` -- variation ${item.variation.number}` : ""}`,
          quantity: item.quantity.toString(),
          unitPrice: item.unitPrice.toString(),
        }))}
        notes={[
          quote.notes,
          quote.paymentTerms && `Payment terms: ${quote.paymentTerms}`,
          quote.includedServices && `Included: ${quote.includedServices}`,
          quote.excludedServices && `Not included: ${quote.excludedServices}`,
          quote.withExemption && "Includes processing of the duty exemption.",
        ]
          .filter(Boolean)
          .join("\n\n") || null}
      />
    </div>
  );
}
