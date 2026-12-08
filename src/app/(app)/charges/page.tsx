import { prisma } from "@/lib/prisma";
import { requirePermission } from "@/lib/session";
import { chargeCatalog } from "@/lib/charges";
import { CHARGE_GROUP_LABELS, CHARGE_GROUPS } from "@/lib/charge-rules";
import { PageHeader } from "@/components/ui";
import ActionForm from "@/components/ActionForm";
import { fieldClass } from "@/components/field-class";
import { addChargeAction, updateChargeAction } from "./actions";

const small = `${fieldClass} !py-1.5`;

export default async function ChargesPage() {
  await requirePermission("catalog.manage");
  const [charges, vendors] = await Promise.all([chargeCatalog(false), prisma.vendor.findMany({ orderBy: { name: "asc" }, select: { id: true, name: true } })]);

  const fields = (c?: (typeof charges)[number]) => (
    <>
      <input name="name" required defaultValue={c?.name} placeholder="Charge name" aria-label="Name" className={`${small} min-w-0 flex-[2_1_12rem]`} />
      <select name="group" defaultValue={c?.group ?? "OTHER"} aria-label="Group" className={`${small} flex-[1_1_9rem]`}>
        {CHARGE_GROUPS.map((g) => (
          <option key={g} value={g}>
            {CHARGE_GROUP_LABELS[g]}
          </option>
        ))}
      </select>
      <select name="vendorId" defaultValue={c?.vendorId ?? ""} aria-label="Usual provider" className={`${small} flex-[1_1_9rem]`}>
        <option value="">Any provider</option>
        {vendors.map((v) => (
          <option key={v.id} value={v.id}>
            {v.name}
          </option>
        ))}
      </select>
      <input name="markupPercent" type="number" min="0" step="0.01" defaultValue={c?.markupPercent?.toString() ?? ""} placeholder="Markup %" aria-label="Markup percent" className={`${small} w-24`} />
      <input name="fixedPrice" type="number" min="0" step="0.01" defaultValue={c?.fixedPrice?.toString() ?? ""} placeholder="Fixed price" aria-label="Fixed customer price" className={`${small} w-28`} />
    </>
  );

  return (
    <div className="max-w-5xl">
      <PageHeader
        title="Charges & prices"
        description="Standard charges officers pick on a job. The customer pays the cost plus the markup %, or the fixed price if you set one. Leave both empty to re-charge at cost (e.g. government duty)."
      />
      <div className="flex flex-col gap-6">
        {CHARGE_GROUPS.map((g) => {
          const rows = charges.filter((c) => c.group === g);
          if (rows.length === 0) return null;
          return (
            <section key={g} className="rounded-lg border border-zinc-200 bg-white dark:border-zinc-800 dark:bg-zinc-950">
              <h2 className="border-b border-zinc-100 px-5 py-3 font-semibold text-zinc-900 dark:border-zinc-800 dark:text-zinc-50">{CHARGE_GROUP_LABELS[g]}</h2>
              <ul className="divide-y divide-zinc-100 dark:divide-zinc-800">
                {rows.map((c) => (
                  <li key={c.id} className={`px-5 py-3 ${c.active ? "" : "opacity-60"}`}>
                    <ActionForm action={updateChargeAction.bind(null, c.id)} submitLabel="Save" keepValues className="flex flex-wrap items-center gap-2" buttonClassName="rounded-md border border-zinc-300 px-3 py-1.5 text-sm font-medium text-zinc-700 hover:bg-zinc-100 dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-800">
                      {fields(c)}
                      <label className="flex items-center gap-1.5 text-xs text-zinc-600 dark:text-zinc-400">
                        <input type="hidden" name="active" value="off" />
                        <input type="checkbox" name="active" defaultChecked={c.active} className="h-4 w-4 accent-brand-600" /> In use
                      </label>
                    </ActionForm>
                  </li>
                ))}
              </ul>
            </section>
          );
        })}
        <section className="rounded-lg border border-dashed border-zinc-300 bg-white p-5 dark:border-zinc-700 dark:bg-zinc-950">
          <h2 className="mb-3 font-semibold text-zinc-900 dark:text-zinc-50">Add a charge</h2>
          <ActionForm action={addChargeAction} submitLabel="Add charge" className="flex flex-wrap items-center gap-2">
            {fields()}
          </ActionForm>
        </section>
      </div>
    </div>
  );
}
