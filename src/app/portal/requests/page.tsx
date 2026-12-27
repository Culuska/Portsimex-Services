import { prisma } from "@/lib/prisma";
import { requireCustomer } from "@/lib/session";
import { Badge, Card, EmptyState, PageHeader } from "@/components/ui";
import ActionForm from "@/components/ActionForm";
import { fieldClass } from "@/components/field-class";
import { formatDate } from "@/lib/format";
import { activeServices } from "@/lib/catalog";
import { submitPortalRequestAction } from "../actions";

export default async function PortalRequests({ searchParams }: { searchParams: Promise<{ sent?: string }> }) {
  const me = await requireCustomer();
  const { sent } = await searchParams;
  const [requests, services] = await Promise.all([
    prisma.serviceRequest.findMany({
      where: { clientId: me.clientId },
      orderBy: { createdAt: "desc" },
      take: 100,
      select: { id: true, requestNumber: true, status: true, createdAt: true, description: true, lines: { select: { service: { select: { name: true } } } } },
    }),
    activeServices(),
  ]);
  return (
    <div>
      <PageHeader title="Requests" description="Ask Portsimex for a service. A manager reviews it and gets back to you." />
      {sent && <p className="mb-4 rounded-md bg-emerald-50 px-4 py-3 text-sm text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300">Thank you -- request {sent} was sent.</p>}
      <Card className="mb-6">
        <h2 id="new" className="mb-3 font-semibold text-zinc-900 dark:text-zinc-50">New request</h2>
        <ActionForm action={submitPortalRequestAction} submitLabel="Send request" keepValues>
          <fieldset className="grid grid-cols-1 gap-1.5 sm:grid-cols-3">
            <legend className="mb-1 text-sm font-medium text-zinc-700 dark:text-zinc-300">Services you need</legend>
            {services.map((s) => (
              <label key={s.id} className="flex items-center gap-2 text-sm">
                <input type="checkbox" name="serviceIds" value={s.id} /> {s.name}
              </label>
            ))}
          </fieldset>
          <textarea name="description" required minLength={10} rows={4} maxLength={4000} placeholder="What do you need? e.g. clear 2 containers arriving at Mogadishu port on 12 January, deliver to our warehouse" className={fieldClass} aria-label="What you need" />
          <label className="flex flex-col gap-1 text-sm text-zinc-600 dark:text-zinc-400 sm:w-60">
            Needed by (optional)
            <input name="requiredBy" type="date" className={fieldClass} />
          </label>
        </ActionForm>
      </Card>
      {requests.length === 0 ? (
        <EmptyState message="No requests yet." />
      ) : (
        <Card className="overflow-x-auto p-0">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-zinc-200 text-zinc-500 dark:border-zinc-800">
              <tr>
                <th className="px-4 py-3 font-medium">Request</th>
                <th className="px-4 py-3 font-medium">Services</th>
                <th className="hidden sm:table-cell px-4 py-3 font-medium">Sent</th>
                <th className="px-4 py-3 font-medium">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800">
              {requests.map((r) => (
                <tr key={r.id}>
                  <td className="px-4 py-3 font-medium">{r.requestNumber}</td>
                  <td className="px-4 py-3 text-zinc-600 dark:text-zinc-400">{r.lines.map((l) => l.service.name).join(", ")}</td>
                  <td className="hidden sm:table-cell px-4 py-3 text-zinc-600 dark:text-zinc-400">{formatDate(r.createdAt)}</td>
                  <td className="px-4 py-3">
                    <Badge status={r.status} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}
    </div>
  );
}
