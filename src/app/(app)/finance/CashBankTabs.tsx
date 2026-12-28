// Cash & bank: one menu item, three tabs -- accounts, cheques and bank
// reconciliation. Each tab shows only to people who may open it (the pages
// check the same permissions on the server).
import Link from "next/link";
import { hasPermission, type Grant } from "@/lib/permission-catalog";

export const CHEQUE_PERMS = ["expenses.pay", "bills.pay", "payments.authorize", "finance.banking"] as const;

export function cashBankTabs(grant: Grant) {
  return [
    { key: "accounts", label: "Accounts & transfers", href: "/finance", show: hasPermission(grant, "finance.view") },
    { key: "cheques", label: "Cheques", href: "/finance/cheques", show: CHEQUE_PERMS.some((p) => hasPermission(grant, p)) },
    { key: "reconcile", label: "Bank reconciliation", href: "/finance/reconcile", show: hasPermission(grant, "finance.banking") },
  ].filter((t) => t.show);
}

export default function CashBankTabs({ grant, current }: { grant: Grant; current: "accounts" | "cheques" | "reconcile" }) {
  const tabs = cashBankTabs(grant);
  return (
    <div className="mb-5">
      <p className="mb-2 text-xs font-semibold uppercase tracking-wider text-zinc-400">Cash &amp; bank</p>
      <nav aria-label="Cash and bank" className="flex gap-1 overflow-x-auto border-b border-zinc-200 dark:border-zinc-800">
        {tabs.map((t) => (
          <Link
            key={t.key}
            href={t.href}
            aria-current={t.key === current ? "page" : undefined}
            className={`-mb-px whitespace-nowrap border-b-2 px-4 py-2 text-sm font-medium ${t.key === current ? "border-brand-600 text-brand-700 dark:text-brand-300" : "border-transparent text-zinc-600 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100"}`}
          >
            {t.label}
          </Link>
        ))}
      </nav>
    </div>
  );
}
