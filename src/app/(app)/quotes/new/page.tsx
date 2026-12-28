import { requirePermission } from "@/lib/session";
import { prisma } from "@/lib/prisma";
import { PageHeader } from "@/components/ui";
import QuoteForm from "../QuoteForm";
import { isRateActive } from "@/lib/agreement-rules";
import { freightKindOf } from "@/lib/freight-procedures";

export default async function NewQuotePage({
  searchParams,
}: {
  searchParams: Promise<{ shipmentId?: string; requestId?: string }>;
}) {
  await requirePermission("quotes.manage");
  const { shipmentId, requestId } = await searchParams;
  // Started from a customer request: the quotation is tied to it.
  const sr = requestId
    ? await prisma.serviceRequest.findFirst({ where: { id: requestId, quoteId: null, status: { in: ["SUBMITTED", "REVIEWED"] } }, select: { id: true, requestNumber: true, clientId: true, lines: { select: { service: { select: { code: true, category: true } } } } } })
    : null;
  // The job type follows the request's service (Import, Export, exemption, other work).
  const first = sr?.lines.map((l) => l.service).find((s) => s.category !== "GOVERNMENT_TAX") ?? sr?.lines[0]?.service;
  const kind = first ? freightKindOf(first.code) : null;
  const defaultType = !first ? undefined : kind === "EXPORT" ? "EXPORT" : kind === "IMPORT" ? "IMPORT" : first.category === "GOVERNMENT_TAX" ? "CUSTOMS_CLEARANCE" : "DOMESTIC";
  const [clients, shipments, purchaseRequests] = await Promise.all([
    prisma.client.findMany({
      orderBy: { name: "asc" },
      select: {
        id: true,
        name: true,
        serviceRates: { select: { serviceType: true, markupPercent: true } },
        paymentTermsDays: true,
        rates: { where: { status: "APPROVED" }, select: { id: true, description: true, unit: true, currency: true, price: true, effectiveFrom: true, effectiveTo: true, status: true, service: { select: { name: true } } } },
      },
    }),
    prisma.shipment.findMany({
      orderBy: { createdAt: "desc" },
      select: { id: true, reference: true, clientId: true },
    }),
    prisma.purchaseRequest.findMany({
      where: { status: "APPROVED", clientId: { not: null }, quoteItem: null },
      select: { id: true, description: true, amount: true, clientId: true, serviceType: true },
    }),
  ]);

  return (
    <div>
      <PageHeader
        title="New quote"
        description={`A quote number (QT-${new Date().getFullYear()}-XXXX) is assigned automatically when you save -- no need to enter one.`}
      />
      <QuoteForm
        clients={clients.map((c) => ({
          ...c,
          serviceRates: c.serviceRates.map((r) => ({
            serviceType: r.serviceType,
            markupPercent: r.markupPercent.toString(),
          })),
          // Only rates valid today are offered.
          rates: c.rates
            .filter((r) => isRateActive(r))
            .map((r) => ({ id: r.id, description: r.description, unit: r.unit, currency: r.currency, price: r.price.toString(), serviceName: r.service?.name ?? null })),
        }))}
        shipments={shipments}
        purchaseRequests={purchaseRequests.map((pr) => ({
          ...pr,
          amount: pr.amount.toString(),
          clientId: pr.clientId!,
        }))}
        defaultShipmentId={shipmentId}
        defaultClientId={sr?.clientId}
        defaultType={defaultType}
        serviceRequest={sr ? { id: sr.id, requestNumber: sr.requestNumber } : null}
      />
    </div>
  );
}
