import { prisma } from "@/lib/prisma";
import { requirePermission } from "@/lib/session";
import { OPTION_LISTS } from "@/lib/service-forms";
import { ensureOptionLists } from "@/lib/service-forms/server";
import { PageHeader } from "@/components/ui";
import ActionForm from "@/components/ActionForm";
import SimpleActionButton from "@/components/SimpleActionButton";
import { fieldClass } from "@/components/field-class";
import { addListItemAction, toggleListItemAction } from "./actions";

export default async function ListsPage() {
  await requirePermission("catalog.manage");
  await ensureOptionLists();
  const items = await prisma.optionListItem.findMany({ orderBy: [{ sortOrder: "asc" }, { label: "asc" }] });
  return (
    <div className="max-w-5xl">
      <PageHeader title="Dropdown lists" description="The choices offered in the service order forms. Removing a choice hides it from new orders; orders already saved keep it." />
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        {Object.entries(OPTION_LISTS).map(([key, list]) => {
          const rows = items.filter((i) => i.listKey === key);
          return (
            <section key={key} className="rounded-lg border border-zinc-200 bg-white p-5 dark:border-zinc-800 dark:bg-zinc-950">
              <h2 className="mb-3 font-semibold text-zinc-900 dark:text-zinc-50">{list.label}</h2>
              <ul className="mb-3 flex flex-col divide-y divide-zinc-100 text-sm dark:divide-zinc-800">
                {rows.map((r) => (
                  <li key={r.id} className="flex items-center justify-between gap-2 py-1.5">
                    <span className={r.active ? "text-zinc-800 dark:text-zinc-200" : "text-zinc-400 line-through"}>{r.label}</span>
                    <SimpleActionButton action={toggleListItemAction.bind(null, r.id)} label={r.active ? "Remove" : "Put back"} className="text-xs text-zinc-500 hover:text-brand-700 hover:underline" />
                  </li>
                ))}
              </ul>
              <ActionForm action={addListItemAction.bind(null, key)} submitLabel="Add" className="flex gap-2">
                <input name="value" required placeholder="New choice" aria-label={`New ${list.label.toLowerCase()} choice`} className={`${fieldClass} min-w-0 flex-1`} />
              </ActionForm>
            </section>
          );
        })}
      </div>
    </div>
  );
}
