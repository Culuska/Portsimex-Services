import { CUSTOMER_PORTAL_ENABLED } from "@/lib/portal-rules";
import Link from "next/link";
import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/session";
import { prisma } from "@/lib/prisma";
import SignOutButton from "@/components/SignOutButton";

// The customer portal: a separate, small site for a customer's own people.
// Only CUSTOMER logins reach it (see proxy.ts); each page also checks.
export default async function PortalLayout({ children }: { children: React.ReactNode }) {
  if (!CUSTOMER_PORTAL_ENABLED) redirect("/login");
  const me = await getCurrentUser();
  if (!me) redirect("/login?ended=1");
  if (me.role !== "CUSTOMER" || !me.vendorClientId) redirect("/");
  if (me.mustChangePassword) redirect("/change-password");
  const client = await prisma.client.findUnique({ where: { id: me.vendorClientId }, select: { name: true } });
  const links = [
    ["/portal", "Overview"],
    ["/portal/requests", "Requests"],
    ["/portal/quotes", "Quotations"],
    ["/portal/jobs", "Jobs"],
    ["/portal/invoices", "Invoices"],
  ] as const;
  return (
    <div className="min-h-screen bg-zinc-50 dark:bg-zinc-950">
      <header className="border-b border-zinc-200 bg-white dark:border-zinc-800 dark:bg-zinc-900">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-3">
          <div>
            <p className="font-semibold text-brand-800 dark:text-brand-200">
              Portsimex <span className="text-red-700">Services</span>
            </p>
            <p className="text-xs text-zinc-500">Customer portal · {client?.name}</p>
          </div>
          <div className="flex items-center gap-3 text-sm text-zinc-600 dark:text-zinc-400">
            <span>{me.name}</span>
            <Link href="/account" className="hover:underline">
              My account
            </Link>
            <SignOutButton />
          </div>
        </div>
        <nav className="mx-auto flex max-w-6xl flex-wrap gap-x-1 px-4" aria-label="Portal">
          {links.map(([href, label]) => (
            <Link key={href} href={href} className="whitespace-nowrap rounded-t-md px-3 py-2 text-sm font-medium text-zinc-700 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-800">
              {label}
            </Link>
          ))}
        </nav>
      </header>
      <main className="mx-auto max-w-6xl px-4 py-6">{children}</main>
    </div>
  );
}
