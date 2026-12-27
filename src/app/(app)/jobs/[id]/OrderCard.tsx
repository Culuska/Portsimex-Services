import { Fold } from "@/components/ui";
import ActionForm from "@/components/ActionForm";
import ServiceFormFields from "@/components/ServiceFormFields";
import { conditionMet, displayValue } from "@/lib/service-forms/engine";
import type { ServiceForm } from "@/lib/service-forms/types";
import { saveOrderDetailsAction } from "../order-actions";

type Line = { id: string; kind: string; data: unknown; status: string | null; reference: string | null; amount: unknown; fileName: string | null; fileUrl: string | null; reversalOfId: string | null; reversedBy: { id: string } | null };

const asVals = (d: unknown): Record<string, string | string[]> =>
  Object.fromEntries(Object.entries(d && typeof d === "object" ? (d as Record<string, unknown>) : {}).map(([k, v]) => [k, Array.isArray(v) ? v.map(String) : v === null || v === undefined ? "" : String(v)]));

/** The service-specific order on the job page: the answers, and the form to change them. */
export function OrderCard({ jobId, form, details, lines, canEdit, lists }: { jobId: string; form: ServiceForm; details: Record<string, unknown>; lines: Line[]; canEdit: boolean; lists: Record<string, string[]> }) {
  const rows = form.lines ? lines.filter((l) => l.kind === form.lines!.kind) : [];
  const answered = form.sections.flatMap((s) => s.fields).filter((f) => details[f.key] !== undefined && details[f.key] !== null && details[f.key] !== "").length;
  const visible: Record<string, unknown> = {};
  return (
    <Fold id="order" title={`Order details -- ${form.name}`} status={answered === 0 ? "Not filled in yet" : `${answered} answers${rows.length ? ` · ${rows.length} ${form.lines!.itemLabel.toLowerCase()}${rows.length === 1 ? "" : "s"}` : ""}`} tone={answered === 0 ? "warn" : "muted"} open={answered === 0 && canEdit}>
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
                    {form.lines.fields.slice(0, 5).map((f) => (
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
                        {form.lines!.fields.slice(0, 5).map((f) => (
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
            </div>
          )}
        </div>
      )}
      {canEdit ? (
        <details open={answered === 0}>
          {answered > 0 && <summary className="mb-3 cursor-pointer text-sm font-medium text-brand-700 hover:underline dark:text-brand-300">Change order details</summary>}
          <ActionForm action={saveOrderDetailsAction.bind(null, jobId)} submitLabel="Save order details" keepValues>
            <ServiceFormFields
              spec={{ sections: form.sections, lines: form.lines }}
              lists={lists}
              initial={asVals(details)}
              initialRows={rows.map((r) => ({
                id: r.id,
                values: asVals(r.data),
                fileName: r.fileName,
                fileHref: r.fileUrl ? `/files/job-line/${r.id}` : null,
                locked: !!r.reversalOfId || !!r.reversedBy || (r.kind === "TOPUP" && r.status === "SUCCESS"),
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
