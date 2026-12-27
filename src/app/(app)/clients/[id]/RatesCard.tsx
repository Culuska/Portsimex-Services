import { prisma } from "@/lib/prisma";
import { Badge, Card } from "@/components/ui";
import ActionForm from "@/components/ActionForm";
import { fieldClass } from "@/components/field-class";
import { formatDate } from "@/lib/format";
import { isRateActive, RATE_UNITS } from "@/lib/agreement-rules";
import { addRateAction, decideRateAction, retireRateAction } from "../rate-actions";

/** The customer's agreed prices (rate card): active, waiting for approval, ended. */
export async function RatesCard({ clientId, userId, canAdd, canApprove }: { clientId: string; userId: string; canAdd: boolean; canApprove: boolean }) {
  const [rates, services] = await Promise.all([
    prisma.clientRate.findMany({
      where: { clientId },
      orderBy: [{ status: "asc" }, { effectiveFrom: "desc" }],
      include: { service: { select: { name: true } }, createdBy: { select: { name: true } }, approvedBy: { select: { name: true } } },
    }),
    canAdd ? prisma.serviceDefinition.findMany({ where: { active: true }, orderBy: { name: "asc" }, select: { id: true, name: true } }) : Promise.resolve([]),
  ]);
  const today = new Date();
  const label = (r: (typeof rates)[number]) =>
    r.status === "APPROVED" ? (isRateActive(r, today) ? "ACTIVE" : r.effectiveFrom > today ? "STARTS_LATER" : "EXPIRED") : r.status;
  const active = rates.filter((r) => label(r) === "ACTIVE").length;
  return (
    <Card className="mb-6">
      <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="font-semibold text-zinc-900 dark:text-zinc-50">Agreed rates</h2>
        <span className="text-sm text-zinc-500">{active ? `${active} active -- used on quotations and job charges` : "No active agreement -- prices are quoted case by case"}</span>
      </div>
      {rates.length > 0 && (
        <div className="mb-4 overflow-x-auto">
          <table className="w-full min-w-[720px] text-left text-sm">
            <thead className="text-xs text-zinc-500">
              <tr>
                <th className="py-1.5 pr-3 font-medium">Service</th>
                <th className="py-1.5 pr-3 font-medium">For</th>
                <th className="py-1.5 pr-3 text-right font-medium">Price</th>
                <th className="py-1.5 pr-3 font-medium">Valid</th>
                <th className="py-1.5 pr-3 font-medium">Status</th>
                <th className="py-1.5 font-medium" />
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800">
              {rates.map((r) => (
                <tr key={r.id} className="align-top">
                  <td className="py-2 pr-3 text-zinc-600 dark:text-zinc-400">{r.service?.name ?? "Any service"}</td>
                  <td className="py-2 pr-3">
                    {r.description}
                    {r.notes && <span className="block text-xs text-zinc-500">{r.notes}</span>}
                    {r.documentUrl && (
                      <a href={`/files/client-rate/${r.id}`} target="_blank" rel="noreferrer" className="block text-xs text-brand-700 hover:underline dark:text-brand-300">
                        Agreement: {r.documentName ?? "document"}
                      </a>
                    )}
                  </td>
                  <td className="py-2 pr-3 text-right font-medium whitespace-nowrap">
                    {r.currency} {Number(r.price).toFixed(2)} <span className="block text-xs font-normal text-zinc-500">{r.unit}</span>
                  </td>
                  <td className="py-2 pr-3 text-zinc-600 whitespace-nowrap dark:text-zinc-400">
                    {formatDate(r.effectiveFrom)} – {r.effectiveTo ? formatDate(r.effectiveTo) : "open"}
                  </td>
                  <td className="py-2 pr-3">
                    <Badge status={label(r)} />
                    <span className="block text-xs text-zinc-500">
                      by {r.createdBy.name}
                      {r.approvedBy ? `; ${r.status === "REJECTED" ? "rejected" : "approved"} by ${r.approvedBy.name}` : ""}
                    </span>
                    {r.status === "REJECTED" && r.decisionNote && <span className="block text-xs text-red-700">{r.decisionNote}</span>}
                  </td>
                  <td className="py-2">
                    {r.status === "PENDING" && canApprove && r.createdById !== userId && (
                      <ActionForm action={decideRateAction.bind(null, r.id)} submitLabel="Save" className="flex min-w-48 flex-col gap-1.5">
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
                    {r.status === "PENDING" && r.createdById === userId && <span className="text-xs text-zinc-500">Another manager approves it</span>}
                    {r.status === "APPROVED" && canApprove && (
                      <ActionForm action={retireRateAction.bind(null, r.id)} submitLabel="Retire" confirmMessage="Retire this rate? Quotations that used it keep their prices." buttonClassName="text-xs text-red-700 hover:underline" />
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {canAdd && (
        <details>
          <summary className="cursor-pointer text-sm font-medium text-brand-700 hover:underline dark:text-brand-300">+ Add an agreed rate</summary>
          <ActionForm action={addRateAction.bind(null, clientId)} submitLabel="Send for approval" className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-6">
            <select name="serviceId" defaultValue="" className={`${fieldClass} sm:col-span-2`} aria-label="Service">
              <option value="">Any service</option>
              {services.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
            <input name="description" required maxLength={200} placeholder="What it covers, e.g. Port handling 40ft" className={`${fieldClass} sm:col-span-4`} aria-label="Description" />
            <input name="price" type="number" min="0" step="0.01" required placeholder="Price" className={fieldClass} aria-label="Price" />
            <input name="currency" defaultValue="USD" maxLength={3} required className={fieldClass} aria-label="Currency" />
            <select name="unit" required defaultValue="per shipment" className={`${fieldClass} sm:col-span-2`} aria-label="Unit">
              {RATE_UNITS.map((u) => (
                <option key={u} value={u}>
                  {u}
                </option>
              ))}
            </select>
            <label className="flex flex-col gap-0.5 text-xs text-zinc-500">
              From
              <input name="effectiveFrom" type="date" required defaultValue={today.toISOString().slice(0, 10)} className={fieldClass} />
            </label>
            <label className="flex flex-col gap-0.5 text-xs text-zinc-500">
              Until (optional)
              <input name="effectiveTo" type="date" className={fieldClass} />
            </label>
            <input name="notes" maxLength={1000} placeholder="Notes (optional)" className={`${fieldClass} sm:col-span-4`} aria-label="Notes" />
            <label className="flex flex-col gap-0.5 text-xs text-zinc-500 sm:col-span-2">
              Agreement document (PDF, JPG, PNG)
              <input name="document" type="file" accept=".pdf,.jpg,.jpeg,.png" className="text-sm" />
            </label>
          </ActionForm>
        </details>
      )}
    </Card>
  );
}
