import { requirePermission } from "@/lib/session";
import { prisma } from "@/lib/prisma";
import { attributableJobs } from "@/lib/jobs";
import { activeMoneyAccounts } from "@/lib/finance";
import { getSettings } from "@/lib/settings";
import { PageHeader } from "@/components/ui";
import ExpenseForm from "../ExpenseForm";
import { createExpenseAction } from "../actions";
import { CHARGE_GROUP_LABELS, type ChargeGroup } from "@/lib/charge-rules";

export default async function NewExpensePage({
  searchParams,
}: {
  searchParams: Promise<{ shipmentId?: string; jobId?: string; charge?: string }>;
}) {
  await requirePermission("expenses.create");
  const { shipmentId, jobId, charge: chargeId } = await searchParams;
  const charge = chargeId ? await prisma.chargeType.findFirst({ where: { id: chargeId, active: true } }) : null;
  const [vendors, shipments, categories, jobs, moneyAccounts] = await Promise.all([
    prisma.vendor.findMany({ orderBy: { name: "asc" }, select: { id: true, name: true } }),
    prisma.shipment.findMany({
      orderBy: { createdAt: "desc" },
      select: { id: true, reference: true },
    }),
    prisma.expenseCategory.findMany({ orderBy: { name: "asc" } }),
    attributableJobs(prisma),
    activeMoneyAccounts(),
  ]);

  return (
    <div>
      <PageHeader
        title={charge ? `Add a charge: ${charge.name}` : "New expense"}
        description={
          charge
            ? `Enter what the provider charged. ${charge.fixedPrice ? `The customer pays the fixed price of ${Number(charge.fixedPrice).toFixed(2)}.` : charge.markupPercent ? `The customer pays the cost plus ${Number(charge.markupPercent)}%.` : "It is re-charged to the customer at cost."}`
            : "Every operational cost should be linked to the job it was spent on."
        }
      />
      <ExpenseForm
        action={createExpenseAction}
        vendors={vendors}
        shipments={shipments}
        categories={categories}
        jobs={jobs}
        moneyAccounts={moneyAccounts}
        allowReceipt
        approvalThreshold={(await getSettings()).expenseApprovalThreshold}
        defaultValues={
          shipmentId || jobId || charge
            ? {
                description: charge?.name ?? "",
                amount: "",
                categoryName: charge ? CHARGE_GROUP_LABELS[charge.group as ChargeGroup].replace(/ \(.*\)$/, "") + " charges" : "",
                vendorId: charge?.vendorId ?? null,
                shipmentId: shipmentId ?? null,
                status: "PENDING",
                incurredAt: new Date(),
                jobId: jobId ?? null,
                billingType: charge ? (charge.markupPercent || charge.fixedPrice ? "BILLABLE_WITH_MARKUP" : "BILLABLE") : undefined,
              }
            : undefined
        }
        submitLabel={charge ? "Add charge" : "Create expense"}
        charge={charge ? { id: charge.id, markupPercent: charge.markupPercent === null ? null : Number(charge.markupPercent), fixedPrice: charge.fixedPrice === null ? null : Number(charge.fixedPrice) } : undefined}
      />
    </div>
  );
}
