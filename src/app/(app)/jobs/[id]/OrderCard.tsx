import { Fold } from "@/components/ui";
import ActionForm from "@/components/ActionForm";
import ServiceFormFields from "@/components/ServiceFormFields";
import { conditionMet, displayValue } from "@/lib/service-forms/engine";
import type { ServiceForm } from "@/lib/service-forms/types";
import { reverseLineAction, saveOrderDetailsAction } from "../order-actions";
import { protectedLine } from "@/lib/service-forms/rules";
import { fieldClass } from "@/components/field-class";

type Line = { id: string; kind: string; data: unknown; status: string | null; reference: string | null; amount: unknown; fileName: string | null; fileUrl: string | null; reversalOfId: string | null; reversedBy: { id: string } | null };

const asVals = (d: unknown): Record<string, string | string[]> =>
  Object.fromEntries(Object.entries(d && typeof d === "object" ? (d as Record<string, unknown>) : {}).map(([k, v]) => [k, Array.isArray(v) ? v.map(String) : v === null || v === undefined ? "" : String(v)]));

/** The service-specific order on the job page: the answers, and the form to change them. */
export function OrderCard({ jobId, form, details, lines, canEdit, lists }: { jobId: string; form: ServiceForm; details: Record<string, unknown>; lines: Line[]; canEdit: boolean; lists: Record<string, string[]> }) {
  const rows = form.lines ? lines.filter((l) => l.kind === form.lines!.kind) : [];
  const answered = form.sections.flatMap((s) => s.fields).filter((f) => details[f.key] !== undefined && details[f.key] !== null && details[f.key] !== "").length;
  const visible: Record<string, unknown> = {};
  // The first five row fields, plus the reference (e.g. transaction ID) if it comes later.
  const cols = form.lines ? [...form.lines.fields.slice(0, 5), ...form.lines.fields.slice(5).filter((f) => f.key === form.lines!.referenceKey)] : [];
  const billable = form.billableLines
    ? form.billableLines(
        details as Record<string, string | number | string[] | null>,
        rows.map((r) => ({ data: r.data, status: r.status, amount: r.amount === null || r.amount === undefined ? null : Number(r.amount), reference: r.reference, reversalOfId: r.reversalOfId, reversedBy: !!r.reversedBy })),
      )
    : [];
  return (
    <Fold id="order" title={`Order details -- ${form.name}`} status={answered === 0 ? "Not filled in yet" : `${answered} answers${rows.length ? ` · ${rows.length} ${form.lines!.itemLabel.replace(/^[A-Z][a-z]/, (c) => c.toLowerCase())}${rows.length === 1 ? "" : "s"}` : ""}`} tone={answered === 0 ? "warn" : "muted"} open={answered === 0 && canEdit}>
      {answered > 0 && (
        <div className="mb-4 flex flex-col gap-4">
          {form.sections.map((s) => {
            if (!conditionMet(s.showIf, visible)) return null;
            const shown = s.fields.filter((f) => {
              if (!conditionMet(f.showIf, visible)) return false;
              if (details[f.key] !== undefined && details[f.key] !== null) visible[f.key] = details[f.key];
              return details[f.key] !== undefined && details[f.key] !== null && details[f.key] !== "";
            });
            if (shown.length === 0) return null;
            return (
              <div key={s.title}>
                <p className="mb-1 text-xs font-semibold text-zinc-500">{s.title}</p>
                <dl className="grid grid-cols-1 gap-x-4 gap-y-1.5 text-sm sm:grid-cols-2">
                  {shown.map((f) => (
                    <div key={f.key} className={f.type === "textarea" ? "sm:col-span-2" : ""}>
                      <dt className="text-xs text-zinc-500">{f.label}</dt>
                      <dd className="whitespace-pre-line text-zinc-900 dark:text-zinc-100">{displayValue(f, details[f.key])}</dd>
                    </div>
                  ))}
                </dl>
              </div>
            );
          })}
          {form.lines && rows.length > 0 && (
            <div className="overflow-x-auto">
              <p className="mb-1 text-xs font-semibold text-zinc-500">{form.lines.title}</p>
              <table className="w-full min-w-[560px] text-left text-sm">
                <thead className="text-xs text-zinc-500">
                  <tr>
                    <th className="py-1 pr-3 font-medium">#</th>
                    {cols.map((f) => (
                      <th key={f.key} className="py-1 pr-3 font-medium">
                        {f.label}
                      </th>
                    ))}
                    {form.lines.fileLabel && <th className="py-1 font-medium">{form.lines.fileLabel}</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800">
                  {rows.map((r, i) => {
                    const d = (r.data ?? {}) as Record<string, unknown>;
                    return (
                      <tr key={r.id}>
                        <td className="py-1.5 pr-3 text-zinc-500">
                          {i + 1}
                          {r.reversalOfId && <span className="ml-1 text-xs text-amber-700">(reversal)</span>}
                          {r.reversedBy && <span className="ml-1 text-xs text-zinc-500">(reversed)</span>}
                        </td>
                        {cols.map((f) => (
                          <td key={f.key} className="py-1.5 pr-3">
                            {displayValue(f, d[f.key])}
                          </td>
                        ))}
                        {form.lines!.fileLabel && (
                          <td className="py-1.5">
                            {r.fileUrl ? (
                              <a href={`/files/job-line/${r.id}`} target="_blank" rel="noreferrer" className="text-brand-700 hover:underline dark:text-brand-300">
                                Open
                              </a>
                            ) : (
                              <span className="text-zinc-400">—</span>
                            )}
                          </td>
                        )}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              {form.lines.amountKey && (
                <p className="mt-2 text-sm text-zinc-700 dark:text-zinc-300">
                  Total ordered: {rows.filter((r) => !r.reversalOfId).reduce((s, r) => s + Number(r.amount ?? 0), 0).toFixed(2)}
                  {form.billableLines && (
                    <>
                      {" "}
                      · <span className="font-semibold">To bill: {billable.reduce((s, c) => s + c.amount, 0).toFixed(2)}</span> ({billable.length} successful, not reversed)
                    </>
                  )}
                </p>
              )}
            </div>
          )}
        </div>
      )}
      {canEdit && form.lines?.kind === "TOPUP" && rows.some((r) => r.status === "SUCCESS" && !r.reversalOfId && !r.reversedBy) && (
        <details className="mb-4 rounded-md border border-amber-200 bg-amber-50/60 p-3 dark:border-amber-900 dark:bg-amber-950/30">
          <summary className="cursor-pointer text-sm font-medium text-amber-800 dark:text-amber-300">Reverse a successful top-up</summary>
          <p className="mt-2 mb-3 text-xs text-zinc-600 dark:text-zinc-400">The top-up stays on record; a linked reversal row is added and the top-up is no longer billed.</p>
          <ActionForm action={reverseLineAction.bind(null, jobId)} submitLabel="Record reversal">
            <select name="lineId" required className={fieldClass} aria-label="Top-up to reverse">
              {rows
                .filter((r) => r.status === "SUCCESS" && !r.reversalOfId && !r.reversedBy)
                .map((r) => {
                  const d = (r.data ?? {}) as Record<string, unknown>;
                  return (
                    <option key={r.id} value={r.id}>
                      {String(d.phone ?? "")} -- {Number(r.amount ?? 0).toFixed(2)} (TX {r.reference})
                    </option>
                  );
                })}
            </select>
            <input name="reason" required minLength={3} maxLength={300} placeholder="Why it is reversed" className={fieldClass} />
            <input name="reversalReference" maxLength={100} placeholder="Operator's reversal / refund reference (optional)" className={fieldClass} />
          </ActionForm>
        </details>
      )}
      {canEdit ? (
        <details open={answered === 0}>
          {answered > 0 && <summary className="mb-3 cursor-pointer text-sm font-medium text-brand-700 hover:underline dark:text-brand-300">Change order details</summary>}
          <ActionForm action={saveOrderDetailsAction.bind(null, jobId)} submitLabel="Save order details" keepValues>
            <ServiceFormFields
              spec={{ sections: form.sections, lines: form.lines }}
              lists={lists}
              initial={asVals(details)}
              initialRows={rows.filter((r) => !r.reversalOfId).map((r) => ({
                id: r.id,
                values: asVals(r.data),
                fileName: r.fileName,
                fileHref: r.fileUrl ? `/files/job-line/${r.id}` : null,
                locked: protectedLine(r),
              }))}
            />
          </ActionForm>
        </details>
      ) : (
        answered === 0 && <p className="text-sm text-zinc-500">The order details haven&apos;t been filled in yet.</p>
      )}
    </Fold>
  );
}
