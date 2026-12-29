import Link from "next/link";
import { redirect } from "next/navigation";
import { auth } from "@/auth";
import { getCurrentUser, MFA_GUARDED } from "@/lib/session";
import { getSettings } from "@/lib/settings";
import { hasPermission } from "@/lib/permission-catalog";
import { prisma } from "@/lib/prisma";
import Sidebar from "@/components/Sidebar";
import MobileMenu from "@/components/MobileMenu";
import { runDailyReminders } from "@/lib/reminders";

export default async function AppLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const session = await auth();
  if (!session?.user) {
    redirect("/login");
  }
  // The cookie alone isn't trusted: the account must still be active and
  // the session not revoked or expired (see lib/session.ts).
  const me = await getCurrentUser();
  if (!me) redirect("/login?ended=1");
  if (me.mustChangePassword) redirect("/change-password");
  const settings = await getSettings();
  const managesMoney = MFA_GUARDED.some((p) => hasPermission(me.grant, p));
  const mfaNudge = settings.requireMfaForManagers && managesMoney && !me.mfaEnabled;

  // Automatic daily reminders (follow-ups, expiring documents, overdue
  // tasks/jobs). Runs at most once per day across all users; a failure here
  // must never stop the page from loading.
  if (["ADMIN", "SUPERVISOR", "STAFF"].includes(session.user.role)) {
    try {
      await runDailyReminders();
    } catch (error) {
      console.error("[reminders]", error);
    }
  }

  const unreadCount = await prisma.notification.count({
    where: { userId: session.user.id, read: false },
  });

  return (
    <div className="flex flex-1 flex-col bg-[#F5F7FA] dark:bg-black sm:flex-row">
      <div className="print:hidden">
        <MobileMenu
          role={session.user.role}
          permissions={me.grant.permissions}
          fullAccess={me.grant.fullAccess}
          userName={session.user.name}
          unreadCount={unreadCount}
        />
      </div>
      <Sidebar role={session.user.role} permissions={me.grant.permissions} fullAccess={me.grant.fullAccess} userName={me.name} unreadCount={unreadCount} />
      <main className="flex-1 overflow-x-hidden p-4 pb-28 sm:p-8 sm:pb-28 print:p-0">
        {mfaNudge && (
          <p className="mb-4 rounded-md border border-amber-300 bg-amber-50 px-4 py-2 text-sm text-amber-900 print:hidden dark:border-amber-800 dark:bg-amber-950 dark:text-amber-200">
            Your role can approve or move money, so two-factor login is required for those actions.{" "}
            <Link href="/account" className="font-medium underline">
              Set it up now
            </Link>
            .
          </p>
        )}
        {children}
      </main>
    </div>
  );
}
