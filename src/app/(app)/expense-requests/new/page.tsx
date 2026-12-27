import Link from "next/link";
import { redirect } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { jobScopeWhere, requirePermission } from "@/lib/session";
import { Card, PageHeader } from "@/components/ui";
import ActionForm from "@/components/ActionForm";
import { fieldClass } from "@/components/field-class";
import { createExpenseRequestAction } from "../actions";
import RequestLines from "../RequestLines";

// Ask for money for a job. Opened from the job page (?job=...), or pick the job here.
export default async function NewExpenseRequestPage({ searchParams }: { searchParams: Promise<{ job?: string }> }) {
  const me = await requirePermission("expenses.create");
  const { job: jobId } = await searchParams;
  const open = { status: { notIn: ["CLOSED", "CANCELLED"] as ("CLOSED" | "CANCELLED")[] } };
  if (!jobId) {
    const jobs = await prisma.job.findMany({
      where: { AND: [jobScopeWhere(me), open] },
      orderBy: { createdAt: "desc" },
      take: 100,
      select: { id: true, jobNumber: true, title: true, client: { select: { name: true } } },
    });
    return (
      <div className="mx-auto max-w-2xl">
        <PageHeader title="Request money" description="Choose the job the money is for." />
        <Card>
          {jobs.length === 0 ? (
            <p className="text-sm text-zinc-500">You have no open jobs.</p>
          ) : (
            <ul className="divide-y divide-zinc-100 dark:divide-zinc-800">
              {jobs.map((j) => (
                <li key={j.id}>
                  <Link href={`/expense-requests/new?job=${j.id}`} className="block py-2.5 text-sm hover:underline">
                    <span className="font-medium">{j.jobNumber}</span> · {j.client.name} <span className="text-zinc-500">· {j.title}</span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    );
  }
  const job = await prisma.job.findFirst({ where: { AND: [{ id: jobId }, jobScopeWhere(me), open] }, select: { id: true, jobNumber: true, title: true, client: { select: { name: true } } } });
  if (!job) redirect("/expense-requests/new");
  const categories = (await prisma.expenseCategory.findMany({ orderBy: { name: "asc" }, select: { name: true } })).map((c) => c.name);

  return (
    <div className="mx-auto max-w-3xl">
      <PageHeader title="Request money" description={`${job.jobNumber} · ${job.client.name} · ${job.title}`} />
      <Card>
        <p className="mb-4 text-sm text-zinc-600 dark:text-zinc-400">
          The Operations Manager approves it, Finance pays you, you confirm you received it, and later you record what you actually spent with the receipts.
        </p>
        <ActionForm action={createExpenseRequestAction.bind(null, job.id)} submitLabel="Send for approval" pendingLabel="Sending…" keepValues>
          <label className="flex flex-col gap-1">
            <span className="text-sm font-medium text-zinc-700 dark:text-zinc-300">What is it for?</span>
            <input name="purpose" required minLength={3} maxLength={300} placeholder="e.g. Port clearance fees for container MSKU1234567" className={fieldClass} />
          </label>
          <RequestLines categories={categories} />
          <textarea name="note" rows={2} maxLength={1000} placeholder="Note for the manager (optional)" className={fieldClass} />
        </ActionForm>
      </Card>
    </div>
  );
}
