import { hasPermission } from "@/lib/permission-catalog";
import { requirePermission } from "@/lib/session";
import { prisma } from "@/lib/prisma";
import { activeServices } from "@/lib/catalog";
import { invoiceTotal } from "@/lib/invoices";
import { SERVICE_CATEGORY_LABELS } from "@/lib/service-templates";
import { PageHeader } from "@/components/ui";
import ServiceRequestForm from "../ServiceRequestForm";

export default async function NewServiceRequestPage({
  searchParams,
}: {
  searchParams: Promise<{ clientId?: string; quoteId?: string }>;
}) {
  const { clientId, quoteId } = await searchParams;
  const [session, clients, services, users, quote] = await Promise.all([
    requirePermission("requests.manage"),
    prisma.client.findMany({ orderBy: { name: "asc" }, select: { id: true, name: true } }),
    activeServices(),
    prisma.user.findMany({
      where: { active: true, role: { in: ["ADMIN", "SUPERVISOR", "STAFF"] } },
      orderBy: { name: "asc" },
      select: { id: true, name: true },
    }),
    quoteId ? prisma.quote.findUnique({ where: { id: quoteId }, include: { items: { include: { variation: { select: { status: true } } } } } }) : null,
  ]);
  // Only an accepted quotation becomes a request; its approved variations count.
  const usable = quote && quote.status === "ACCEPTED" ? quote : null;
  const quoteItems = usable ? usable.items.filter((i) => !i.variation || i.variation.status === "APPROVED") : [];
  const exemption = usable?.withExemption ? services.find((s) => s.code === "TAX_EXEMPTION") : undefined;

  return (
    <div>
      <PageHeader
        title="New service request"
        description={`Every service starts here. A request number (SR-${new Date().getFullYear()}-NNNNN) is assigned automatically; once approved, each requested service opens its own job.`}
      />
      <ServiceRequestForm
        clients={clients}
        services={services.map((s) => ({ id: s.id, name: s.name, categoryLabel: SERVICE_CATEGORY_LABELS[s.category], slaDays: s.slaDays }))}
        users={users}
        canApprove={hasPermission(session.grant, "requests.approve")}
        defaults={{
          clientId: usable?.clientId ?? clientId,
          quoteId: usable?.id,
          quoteNumber: usable?.quoteNumber,
          serviceIds: exemption ? [exemption.id] : undefined,
          description: usable ? [`From quotation ${usable.quoteNumber}:`, ...quoteItems.map((i) => `- ${i.description}`), usable.notes ?? ""].join("\n").trim() : undefined,
          estimatedRevenue: usable ? String(invoiceTotal(quoteItems)) : undefined,
        }}
      />
    </div>
  );
}
