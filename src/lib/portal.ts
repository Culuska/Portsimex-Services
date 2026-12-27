// Customer portal: what a customer may see, always filtered by their own
// company. Nothing here returns internal notes, costs or other customers.
import { prisma } from "@/lib/prisma";
import { invoiceTotals } from "@/lib/invoices";

export const VISIBLE_INVOICE = { status: { notIn: ["DRAFT", "CANCELLED"] as ("DRAFT" | "CANCELLED")[] } };
export const VISIBLE_QUOTE = { status: { not: "DRAFT" as const } };

export const JOB_STATUS_TEXT: Record<string, string> = {
  OPEN: "Received",
  IN_PROGRESS: "In progress",
  WAITING: "Waiting (authorities / documents)",
  COMPLETED: "Completed",
  CLOSED: "Closed",
  CANCELLED: "Cancelled",
};

export { customerStep } from "@/lib/portal-rules";

/** Invoice amounts for the customer: total, paid, still to pay. */
export async function customerInvoices(clientId: string) {
  const invoices = await prisma.invoice.findMany({
    where: { clientId, ...VISIBLE_INVOICE },
    orderBy: { issueDate: "desc" },
    include: { items: true, payments: { select: { amount: true, paidAt: true, method: true } } },
  });
  return invoices.map((i) => {
    const t = invoiceTotals(i);
    const paid = i.payments.reduce((s, p) => s + Number(p.amount), 0);
    return { id: i.id, number: i.invoiceNumber, status: i.status, issueDate: i.issueDate, dueDate: i.dueDate, total: t.total, paid, due: Math.round((t.total - paid) * 100) / 100, payments: i.payments };
  });
}
