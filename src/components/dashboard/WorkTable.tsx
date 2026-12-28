// The "My work" table: action, job, customer, person, due date, status and
// priority, most urgent first. Each row opens the record to act on.
import Link from "next/link";
import { formatDate } from "@/lib/format";
import type { WorkItem } from "@/lib/dashboard/my-work";
import { Empty, Pill, type Tone } from "./kit";

const STATE: Record<WorkItem["state"], { label: string; tone: Tone }> = {
  overdue: { label: "Overdue", tone: "red" },
  today: { label: "Due today", tone: "amber" },
  upcoming: { label: "Upcoming", tone: "grey" },
  none: { label: "Open", tone: "grey" },
  done: { label: "Completed", tone: "green" },
};
const PRIORITY: Record<WorkItem["priority"], string> = {
  URGENT: "font-semibold text-accent-600 dark:text-red-400",
  HIGH: "font-medium text-accent-600 dark:text-red-400",
  NORMAL: "text-zinc-600 dark:text-zinc-400",
  LOW: "text-zinc-500",
};

export default function WorkTable({ items, limit, compact = false }: { items: WorkItem[]; limit?: number; compact?: boolean }) {
  const shown = limit ? items.slice(0, limit) : items;
  if (shown.length === 0) return <Empty>You&apos;re up to date -- nothing waiting for you.</Empty>;
  if (compact) {
    return (
      <div>
        <ul className="divide-y divide-zinc-100 dark:divide-zinc-800">
          {shown.map((w) => (
            <li key={w.key}>
              <Link href={w.href} className="flex items-start gap-3 px-4 py-2.5 hover:bg-zinc-50 dark:hover:bg-zinc-900/40">
                <span className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${w.state === "overdue" ? "bg-accent-600" : w.state === "today" ? "bg-amber-500" : "bg-brand-600"}`} aria-hidden />
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-medium text-zinc-900 dark:text-zinc-50">{w.what}</span>
                  <span className="block truncate text-xs text-zinc-500">
                    <span className="text-brand-700 dark:text-brand-300">{w.ref}</span>
                    {w.customer ? ` · ${w.customer}` : ""}
                    {w.due ? ` · due ${formatDate(w.due)}` : ""}
                  </span>
                </span>
                <span className="flex shrink-0 flex-col items-end gap-1">
                  <Pill tone={STATE[w.state].tone}>{STATE[w.state].label}</Pill>
                  {w.priority !== "NORMAL" && <span className={`text-xs ${PRIORITY[w.priority]}`}>{w.priority.charAt(0) + w.priority.slice(1).toLowerCase()}</span>}
                </span>
              </Link>
            </li>
          ))}
        </ul>
        {limit && items.length > limit && <p className="border-t border-zinc-100 px-4 py-2 text-xs text-zinc-500 dark:border-zinc-800">+ {items.length - limit} more on My work.</p>}
      </div>
    );
  }
  const th = "px-4 py-2.5 text-left text-xs font-semibold uppercase tracking-wide text-zinc-500";
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[860px] text-sm">
        <thead className="border-b border-zinc-200 dark:border-zinc-800">
          <tr>
            <th className={th}>Action</th>
            <th className={th}>Job no.</th>
            <th className={th}>Customer</th>
            <th className={th}>Assigned</th>
            <th className={th}>Due date</th>
            <th className={th}>Status</th>
            <th className={th}>Priority</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800">
          {shown.map((w) => (
            <tr key={w.key} className="hover:bg-zinc-50 dark:hover:bg-zinc-900/40">
              <td className="px-4 py-2.5">
                <Link href={w.href} className="flex items-center gap-2 font-medium text-zinc-900 hover:underline dark:text-zinc-50">
                  <span className={`h-2 w-2 shrink-0 rounded-full ${w.state === "overdue" ? "bg-accent-600" : w.state === "today" ? "bg-amber-500" : "bg-brand-600"}`} aria-hidden />
                  {w.what}
                </Link>
                {w.note && <span className="ml-4 text-xs text-zinc-500">{w.note}</span>}
              </td>
              <td className="whitespace-nowrap px-4 py-2.5">
                <Link href={w.href} className="text-brand-700 hover:underline dark:text-brand-300">
                  {w.ref}
                </Link>
              </td>
              <td className="px-4 py-2.5 text-zinc-700 dark:text-zinc-300">{w.customer ?? "—"}</td>
              <td className="px-4 py-2.5 text-zinc-600 dark:text-zinc-400">{w.person ?? "—"}</td>
              <td className="whitespace-nowrap px-4 py-2.5 text-zinc-600 dark:text-zinc-400">{w.due ? formatDate(w.due) : "—"}</td>
              <td className="px-4 py-2.5">
                <Pill tone={STATE[w.state].tone}>{STATE[w.state].label}</Pill>
              </td>
              <td className={`px-4 py-2.5 ${PRIORITY[w.priority]}`}>{w.priority.charAt(0) + w.priority.slice(1).toLowerCase()}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {limit && items.length > limit && <p className="border-t border-zinc-100 px-4 py-2 text-xs text-zinc-500 dark:border-zinc-800">+ {items.length - limit} more on My work.</p>}
    </div>
  );
}
