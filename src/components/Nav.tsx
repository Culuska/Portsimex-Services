"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useSyncExternalStore } from "react";
import type { Role } from "@/lib/roles";
import { Icon } from "@/components/icons";

// `section` starts a small heading inside a department (e.g. Finance → Receivables).
type NavLink = { href: string; label: string; anyOf?: string[]; icon?: string; section?: string };

// The menu is grouped by what people do, in plain words; each link shows
// only to users holding one of its permissions (pages and actions enforce
// the same permissions server-side), so every person sees only their own
// department's pages. Old screens from the first version of the app sit in
// their own group, for full-access users only.
const GROUPS: { key: string; label: string; icon: string; links: NavLink[] }[] = [
  {
    key: "work",
    icon: "jobs",
    label: "Work",
    links: [
      // In the order of the daily flow: request -> quotation -> job -> follow-up and money.
      { section: "Overview", icon: "summary", href: "/overview", label: "Operations summary", anyOf: ["reports.operational"] },
      { section: "Requests", icon: "inbox", href: "/service-requests", label: "Customer requests", anyOf: ["requests.manage", "requests.approve"] },
      { section: "Requests", icon: "invoice", href: "/quotes", label: "Quotations", anyOf: ["quotes.manage"] },
      { section: "Jobs", icon: "jobs", href: "/jobs", label: "All jobs", anyOf: ["jobs.view"] },
      { section: "Jobs", icon: "import", href: "/import", label: "Import", anyOf: ["jobs.view"] },
      { section: "Jobs", icon: "export", href: "/export", label: "Export", anyOf: ["jobs.view"] },
      { section: "Jobs", icon: "fleet", href: "/fleet", label: "Fleet", anyOf: ["jobs.view"] },
      { section: "Jobs", icon: "government", href: "/cases", label: "Government cases", anyOf: ["jobs.view"] },
      { section: "Follow-up and money", icon: "clock", href: "/reminders", label: "Follow-ups", anyOf: ["jobs.view"] },
      { section: "Follow-up and money", icon: "wallet", href: "/expense-requests", label: "Expense requests", anyOf: ["expenses.create", "expenses.approve", "expenses.pay"] },
    ],
  },
  {
    key: "customers",
    icon: "customers",
    label: "Customers",
    links: [
      { href: "/clients", label: "Customers", anyOf: ["clients.view"] },
    ],
  },
  {
    key: "finance",
    icon: "finance",
    label: "Finance",
    links: [
      { section: "Receivables", href: "/finance/handover", label: "Jobs to check", anyOf: ["invoices.manage", "finance.view"] },
      { section: "Receivables", href: "/invoices", label: "Invoices", anyOf: ["invoices.view"] },
      { section: "Receivables", href: "/finance/payments", label: "Customer payments", anyOf: ["invoices.view", "payments.record", "finance.view"] },
      { section: "Receivables", href: "/finance/advances", label: "Customer advances", anyOf: ["finance.view", "payments.record"] },
      { section: "Payables", href: "/expenses", label: "Expenses", anyOf: ["expenses.view"] },
      { section: "Payables", href: "/finance/bills", label: "Supplier bills", anyOf: ["finance.view", "bills.manage"] },
      // Accounts, Cheques and Bank reconciliation are tabs of this one page.
      { section: "Banking", href: "/finance", label: "Cash & bank", anyOf: ["finance.view", "expenses.pay", "bills.pay", "payments.authorize", "finance.banking"] },
      { section: "Reports", href: "/reports", label: "Profit by job", anyOf: ["reports.operational"] },
      { section: "Reports", href: "/finance/reports/profit-loss", label: "Financial reports", anyOf: ["reports.financial"] },
      { section: "Reports", href: "/accounting", label: "Accounting", anyOf: ["reports.financial"] },
    ],
  },
  // No Suppliers menu: the supplier list lives under Settings; purchase
  // requests aren't used (their pages still open from old links).
  {
    key: "admin",
    icon: "settings",
    label: "Settings",
    links: [
      { href: "/users", label: "Users & roles", anyOf: ["users.manage"] },
      { href: "/settings", label: "Company settings", anyOf: ["settings.manage"] },
      { href: "/services", label: "Services & procedures", anyOf: ["catalog.manage"] },
      { href: "/charges", label: "Charges & prices", anyOf: ["catalog.manage"] },
      // Kept for expenses, supplier bills and port handling (ARIMAS, ALPERAK).
      { href: "/vendors", label: "Suppliers list", anyOf: ["catalog.manage"] },
      { href: "/settings/lists", label: "Dropdown lists", anyOf: ["catalog.manage"] },
      { href: "/agencies", label: "Government offices", anyOf: ["agencies.manage"] },
      { href: "/audit", label: "History log", anyOf: ["audit.view"] },
    ],
  },
  {
    key: "old",
    icon: "archive",
    label: "Old screens",
    links: [
      { href: "/shipments", label: "Shipments (old)", anyOf: ["__admin__"] },
      { href: "/ministries", label: "Exemption registry (old)", anyOf: ["__admin__"] },
      { href: "/ministry", label: "Exemption queue (old)", anyOf: ["__admin__"] },
      { href: "/deliveries", label: "Deliveries (old)", anyOf: ["__admin__"] },
    ],
  },
];

const NEW_WORK: NavLink = { href: "/work/new", label: "New work", anyOf: ["requests.manage"] };
const HOME_PERMS = ["jobs.view", "finance.view", "invoices.view", "expenses.view", "clients.view"];
const DASHBOARD: NavLink = { href: "/", label: "Dashboard", anyOf: HOME_PERMS, icon: "dashboard" };
const MY_WORK: NavLink = { href: "/my-work", label: "My work", anyOf: HOME_PERMS, icon: "mywork" };

// Roles scoped to the ministry-clearance module get a focused menu instead
// of the full internal ops app (which shows every client's data).
const roleLinks: Partial<Record<Role, NavLink[]>> = {
  MINISTRY_REGISTRAR: [{ href: "/ministries", label: "Tax Exemption Registry" }],
  MINISTRY_OFFICER: [{ href: "/ministry", label: "Tax Exemption Queue" }],
  VENDOR: [{ href: "/my-shipments", label: "My Shipments" }],
  LOGISTICS_STAFF: [{ href: "/deliveries", label: "Deliveries" }],
};

const STORAGE_KEY = "portsimex.nav.open";
const CHANGE_EVENT = "portsimex-nav-change";

// Expanded departments live in localStorage (per browser); reads and
// writes are guarded because storage can be blocked (private browsing).
function readOpen(): string {
  try {
    return localStorage.getItem(STORAGE_KEY) ?? "[]";
  } catch {
    return "[]";
  }
}
function writeOpen(keys: string[]) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(keys));
  } catch {
    // ignore -- the menu still works, it just won't be remembered
  }
  window.dispatchEvent(new Event(CHANGE_EVENT));
}
function subscribeOpen(callback: () => void) {
  window.addEventListener(CHANGE_EVENT, callback);
  window.addEventListener("storage", callback);
  return () => {
    window.removeEventListener(CHANGE_EVENT, callback);
    window.removeEventListener("storage", callback);
  };
}
function parseOpen(raw: string): string[] {
  try {
    const v = JSON.parse(raw);
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

function linkClass(active: boolean, nested = false) {
  return `flex items-center gap-2.5 rounded-md ${nested ? "py-1.5 pl-3 pr-3" : "px-3 py-2"} text-sm font-medium transition-colors ${
    active ? "bg-brand-600 text-white" : "text-zinc-600 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-800"
  }`;
}
const iconLink = (active: boolean) =>
  `flex h-10 w-10 items-center justify-center rounded-md transition-colors ${active ? "bg-brand-600 text-white" : "text-zinc-600 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-800"}`;

export default function Nav({
  role,
  permissions,
  fullAccess,
  onNavigate,
  collapsed = false,
}: {
  role: Role;
  permissions: string[];
  fullAccess: boolean;
  onNavigate?: () => void;
  /** Icons only (the desktop menu can be shrunk). */
  collapsed?: boolean;
}) {
  const pathname = usePathname();
  // "Users & Roles" is for the Super Admin only, even among full-access accounts.
  const allowed = (l: NavLink) =>
    l.anyOf?.includes("users.manage") ? permissions.includes("users.manage") : fullAccess || !l.anyOf || l.anyOf.some((p) => permissions.includes(p));
  const groups = GROUPS.map((g) => ({ ...g, links: g.links.filter(allowed) })).filter((g) => g.links.length > 0);
  const all = [DASHBOARD, MY_WORK, ...groups.flatMap((g) => g.links)];

  // The most specific matching link wins (/finance/bills over /finance).
  const matches = (href: string) => (href === "/" ? pathname === "/" : pathname === href || pathname.startsWith(`${href}/`));
  const isActive = (href: string) =>
    matches(href) && !all.some((o) => o.href.length > href.length && o.href.startsWith(href) && matches(o.href));
  const activeGroup = groups.find((g) => g.links.some((l) => isActive(l.href)))?.key;

  // Which departments are expanded: remembered in this browser; the current
  // page's department always opens.
  const raw = useSyncExternalStore(subscribeOpen, readOpen, () => "[]");
  const open = parseOpen(raw);
  const toggle = (key: string) => writeOpen(open.includes(key) ? open.filter((k) => k !== key) : [...open, key]);

  const portal = roleLinks[role];
  if (portal) {
    return (
      <nav className="flex flex-col gap-1">
        {portal.map((item) => (
          <Link key={item.href} href={item.href} onClick={onNavigate} className={linkClass(matches(item.href))}>
            {item.label}
          </Link>
        ))}
      </nav>
    );
  }

  if (collapsed) {
    return (
      <nav className="flex flex-col items-center gap-1" aria-label="Main">
        {allowed(NEW_WORK) && (
          <Link href={NEW_WORK.href} title={NEW_WORK.label} aria-label={NEW_WORK.label} className="mb-2 flex h-10 w-10 items-center justify-center rounded-md bg-accent-600 text-white hover:bg-accent-700">
            <Icon name="plus" />
          </Link>
        )}
        {[DASHBOARD, MY_WORK].filter(allowed).map((l) => (
          <Link key={l.href} href={l.href} title={l.label} aria-label={l.label} className={iconLink(isActive(l.href))}>
            <Icon name={l.icon!} />
          </Link>
        ))}
        <span className="my-1 h-px w-8 bg-zinc-200 dark:bg-zinc-800" />
        {groups.flatMap((g) =>
          g.key === "work"
            ? g.links.map((l) => (
                <Link key={l.href} href={l.href} title={l.label} aria-label={l.label} className={iconLink(isActive(l.href))}>
                  <Icon name={l.icon ?? g.icon} />
                </Link>
              ))
            : [
                <Link key={g.key} href={g.links[0].href} title={g.label} aria-label={g.label} className={iconLink(activeGroup === g.key)}>
                  <Icon name={g.icon} />
                </Link>,
              ],
        )}
      </nav>
    );
  }

  return (
    <nav className="flex flex-col gap-0.5" aria-label="Main">
      {allowed(NEW_WORK) && (
        <Link
          href={NEW_WORK.href}
          onClick={onNavigate}
          className={`mb-3 flex items-center justify-center gap-2 rounded-lg px-3 py-2.5 text-sm font-semibold text-white shadow-sm transition-colors ${matches(NEW_WORK.href) ? "bg-accent-700" : "bg-accent-600 hover:bg-accent-700"}`}
        >
          <Icon name="plus" className="h-4 w-4" />
          {NEW_WORK.label}
        </Link>
      )}
      {[DASHBOARD, MY_WORK].filter(allowed).map((l) => (
        <Link key={l.href} href={l.href} onClick={onNavigate} className={linkClass(isActive(l.href))}>
          <Icon name={l.icon!} className="h-[18px] w-[18px]" />
          {l.label}
        </Link>
      ))}
      {groups.map((g) => {
        // Work is the daily section: always open, under a heading.
        if (g.key === "work") {
          return (
            <div key={g.key} className="mt-3">
              <p className="px-3 pb-1 text-[11px] font-semibold uppercase tracking-wider text-zinc-400">{g.label}</p>
              <div className="flex flex-col gap-0.5">
                {g.links.map((l, i) => (
                  <div key={l.href}>
                    {l.section && l.section !== g.links[i - 1]?.section && (
                      <p className={`px-3 pb-0.5 text-[11px] font-medium text-zinc-400 ${i > 0 ? "pt-2" : ""}`}>{l.section}</p>
                    )}
                    <Link href={l.href} onClick={onNavigate} className={linkClass(isActive(l.href))}>
                      <Icon name={l.icon ?? g.icon} className="h-[18px] w-[18px]" />
                      {l.label}
                    </Link>
                  </div>
                ))}
              </div>
              <span className="mx-3 mt-3 block h-px bg-zinc-200 dark:bg-zinc-800" />
            </div>
          );
        }
        // A department with a single page is just a link.
        if (g.links.length === 1) {
          const l = g.links[0];
          return (
            <Link key={g.key} href={l.href} onClick={onNavigate} className={linkClass(isActive(l.href))}>
              <Icon name={g.icon} className="h-[18px] w-[18px]" />
              {l.label}
            </Link>
          );
        }
        const expanded = open.includes(g.key) || activeGroup === g.key;
        return (
          <div key={g.key}>
            <button
              type="button"
              onClick={() => toggle(g.key)}
              aria-expanded={expanded}
              className={`flex w-full items-center justify-between rounded-md px-3 py-2 text-left text-sm font-medium transition-colors hover:bg-zinc-100 dark:hover:bg-zinc-800 ${
                activeGroup === g.key ? "text-brand-700 dark:text-brand-300" : "text-zinc-700 dark:text-zinc-200"
              }`}
            >
              <span className="flex items-center gap-2.5">
                <Icon name={g.icon} className="h-[18px] w-[18px]" />
                {g.label}
              </span>
              <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden className={`text-zinc-400 transition-transform ${expanded ? "rotate-90" : ""}`}>
                <path d="M4 2l4 4-4 4" fill="none" stroke="currentColor" strokeWidth="1.5" />
              </svg>
            </button>
            {expanded && (
              <div className="mb-1 ml-5 mt-0.5 flex flex-col gap-0.5 border-l border-zinc-200 pl-2 dark:border-zinc-800">
                {g.links.map((l, i) => (
                  <div key={l.href}>
                    {l.section && l.section !== g.links[i - 1]?.section && (
                      <p className={`px-3 pb-0.5 text-[11px] font-semibold uppercase tracking-wider text-zinc-400 ${i > 0 ? "pt-2" : "pt-1"}`}>{l.section}</p>
                    )}
                    <Link href={l.href} onClick={onNavigate} className={linkClass(isActive(l.href), true)}>
                      {l.label}
                    </Link>
                  </div>
                ))}
              </div>
            )}
          </div>
        );
      })}
    </nav>
  );
}
