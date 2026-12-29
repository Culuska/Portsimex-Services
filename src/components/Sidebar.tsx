"use client";

// Desktop sidebar: logo, menu, notifications, account and sign out. It can
// be shrunk to icons; the choice is remembered in this browser.
import Link from "next/link";
import { useSyncExternalStore } from "react";
import Nav from "./Nav";
import { Icon } from "./icons";
import { signOutAction } from "@/app/(app)/actions";
import type { Role } from "@/lib/roles";

const KEY = "portsimex.nav.collapsed";
const EVENT = "portsimex-nav-collapsed";
function read(): string {
  try {
    return localStorage.getItem(KEY) ?? "0";
  } catch {
    return "0";
  }
}
function subscribe(cb: () => void) {
  window.addEventListener(EVENT, cb);
  window.addEventListener("storage", cb);
  return () => {
    window.removeEventListener(EVENT, cb);
    window.removeEventListener("storage", cb);
  };
}
function setCollapsed(v: boolean) {
  try {
    localStorage.setItem(KEY, v ? "1" : "0");
  } catch {
    // storage blocked: the switch still works for this page
  }
  window.dispatchEvent(new Event(EVENT));
}

export default function Sidebar({ role, permissions, fullAccess, userName, unreadCount }: { role: Role; permissions: string[]; fullAccess: boolean; userName: string; unreadCount: number }) {
  const collapsed = useSyncExternalStore(subscribe, read, () => "0") === "1";
  const initial = userName.trim().charAt(0).toUpperCase() || "?";
  return (
    <aside
      className={`sticky top-0 hidden h-screen shrink-0 flex-col justify-between overflow-y-auto border-r border-zinc-200 bg-white pt-4 pb-20 transition-[width] print:!hidden sm:flex dark:border-zinc-800 dark:bg-zinc-950 ${collapsed ? "w-[72px] px-2" : "w-60 px-3"}`}
    >
      <div>
        <div className={`mb-5 flex items-center ${collapsed ? "flex-col gap-3" : "justify-between px-2"}`}>
          <Link href="/" className="flex items-center gap-2" aria-label="Portsimex Services -- dashboard">
            <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-brand-600 text-lg font-bold text-white">P</span>
            {!collapsed && (
              <span className="leading-tight">
                <span className="block text-sm font-bold tracking-wide text-brand-800 dark:text-brand-200">PORTSIMEX</span>
                <span className="block text-[10px] font-semibold tracking-[0.2em] text-accent-600">SERVICES</span>
              </span>
            )}
          </Link>
          <button
            type="button"
            onClick={() => setCollapsed(!collapsed)}
            aria-label={collapsed ? "Expand the menu" : "Shrink the menu"}
            title={collapsed ? "Expand the menu" : "Shrink the menu"}
            className="rounded-md p-1.5 text-zinc-500 hover:bg-zinc-100 dark:hover:bg-zinc-800"
          >
            <Icon name={collapsed ? "chevronRight" : "chevronLeft"} className="h-4 w-4" />
          </button>
        </div>
        <Nav role={role} permissions={permissions} fullAccess={fullAccess} collapsed={collapsed} />
      </div>

      <div className={`mt-6 border-t border-zinc-200 pt-3 dark:border-zinc-800 ${collapsed ? "flex flex-col items-center gap-2" : ""}`}>
        <Link
          href="/notifications"
          title="Notifications"
          className={`relative flex items-center gap-2.5 rounded-md text-sm text-zinc-600 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-800 ${collapsed ? "h-10 w-10 justify-center" : "px-3 py-2"}`}
        >
          <Icon name="bell" className="h-[18px] w-[18px]" />
          {!collapsed && <span className="flex-1">Notifications</span>}
          {unreadCount > 0 && (
            <span className={`rounded-full bg-accent-600 px-1.5 text-xs font-semibold text-white ${collapsed ? "absolute -right-0.5 -top-0.5" : ""}`}>{unreadCount}</span>
          )}
        </Link>
        <Link href="/account" title="My account" className={`flex items-center gap-2.5 rounded-md hover:bg-zinc-100 dark:hover:bg-zinc-800 ${collapsed ? "h-10 w-10 justify-center" : "px-3 py-2"}`}>
          <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-brand-600 text-xs font-semibold text-white">{initial}</span>
          {!collapsed && (
            <span className="min-w-0">
              <span className="block truncate text-sm font-medium text-zinc-900 dark:text-zinc-50">{userName}</span>
              <span className="block text-xs text-zinc-500">Account settings</span>
            </span>
          )}
        </Link>
        <form action={signOutAction}>
          <button type="submit" title="Sign out" className={`flex items-center gap-2.5 rounded-md text-sm text-zinc-500 hover:bg-zinc-100 hover:text-zinc-900 dark:hover:bg-zinc-800 dark:hover:text-zinc-100 ${collapsed ? "h-10 w-10 justify-center" : "w-full px-3 py-2"}`}>
            <Icon name="logout" className="h-[18px] w-[18px]" />
            {!collapsed && "Sign out"}
          </button>
        </form>
      </div>
    </aside>
  );
}
