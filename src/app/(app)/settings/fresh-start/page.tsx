import Link from "next/link";
import { prisma } from "@/lib/prisma";
import { requireSuperAdmin } from "@/lib/session";
import { Card, PageHeader } from "@/components/ui";
import ActionForm from "@/components/ActionForm";
import { fieldClass } from "@/components/field-class";
import { formatDate } from "@/lib/format";
import { backupStatus } from "@/lib/db-backup";
import { freshStartReport, masterLists } from "@/lib/fresh-start";
import { startFreshAction } from "./actions";

export const dynamic = "force-dynamic";

// Settings → Start fresh (Super Admin only): clear every operational and
// financial record after downloading a verified backup.
export default async function FreshStartPage() {
  const me = await requireSuperAdmin();
  const [report, master, backup, lastFresh] = await Promise.all([
    freshStartReport(prisma),
    masterLists(prisma),
    backupStatus(me.id),
    prisma.auditLog.findFirst({ where: { action: "FRESH_START" }, orderBy: { createdAt: "desc" } }),
  ]);
  const cleared = report.clear.reduce((s, t) => s + t.count, 0);
  const { last: lastBackup, saved, ok: backupOk } = backup;
  const n = (t: string) => report.clear.find((r) => r.table === t)?.count ?? 0;

  return (
    <div className="max-w-3xl">
      <p className="mb-2 text-sm">
        <Link href="/settings" className="text-brand-600 hover:underline">
          ← Settings
        </Link>
      </p>
      <PageHeader title="Start fresh" description="Clear every job, request, quotation, money request, expense, invoice, payment and ledger entry, so the company starts on a clean system." />

      {lastFresh && (
        <p className="mb-4 rounded-md bg-emerald-50 px-4 py-3 text-sm text-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-200">
          Last fresh start: {formatDate(lastFresh.createdAt)} by {lastFresh.actorName ?? "the Super Admin"}. {lastFresh.message}
        </p>
      )}

      <Card className="mb-6">
        <h2 className="mb-2 font-semibold text-zinc-900 dark:text-zinc-50">What will be cleared</h2>
        {cleared === 0 ? (
          <p className="text-sm text-zinc-500">Nothing -- there are no transactions.</p>
        ) : (
          <ul className="grid grid-cols-1 gap-1 text-sm text-zinc-700 sm:grid-cols-2 dark:text-zinc-300">
            <li>{n("service_requests")} requests</li>
            <li>{n("jobs")} jobs</li>
            <li>{n("quotes")} quotations</li>
            <li>{n("expense_requests")} money requests</li>
            <li>{n("expenses")} expenses</li>
            <li>{n("invoices")} invoices</li>
            <li>{n("payments")} payments</li>
            <li>{n("ledger_transactions")} ledger entries</li>
            <li>{n("cheques")} cheques, {n("bank_statement_lines")} bank statement lines</li>
            <li>{n("vehicle_bookings")} vehicle bookings</li>
            <li>{n("notifications")} notifications</li>
            <li>{report.files} attached files, {report.audit.remove} history entries about them</li>
          </ul>
        )}
        <p className="mt-3 text-sm text-zinc-500">
          Always kept: users and their logins, roles, settings, services and procedures, dropdown lists, government offices, chart of accounts, cash and bank accounts (balances start at 0).
        </p>
        {report.manualJournal.length > 0 && (
          <p className="mt-3 rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
            {report.manualJournal.length} manual journal entr{report.manualJournal.length === 1 ? "y" : "ies"} will be cleared too -- if any is a real opening balance, re-enter it afterwards.
          </p>
        )}
      </Card>

      <Card className="mb-6">
        <h2 className="mb-2 font-semibold text-zinc-900 dark:text-zinc-50">Step 1 -- download the backup</h2>
        <p className="mb-3 text-sm text-zinc-600 dark:text-zinc-400">
          A full copy of the database, your way back if anything is ever needed. It holds every customer detail and the password hashes: keep it private, don&apos;t email or share it.
        </p>
        <a href="/settings/fresh-start/backup" className="inline-block rounded-md bg-brand-600 px-4 py-2 text-sm font-medium text-white hover:bg-brand-700">
          Download backup
        </a>
        <p className="mt-3 text-sm">
          {backupOk ? (
            <span className="text-emerald-700 dark:text-emerald-400">✓ Backup {saved?.fileName} downloaded {formatDate(lastBackup!.createdAt)} -- valid for the clean-up.</span>
          ) : lastBackup ? (
            <span className="text-amber-700 dark:text-amber-400">Your last backup is too old or the data has changed since -- download a new one.</span>
          ) : (
            <span className="text-zinc-500">No backup yet. After the download finishes, reload this page.</span>
          )}
        </p>
      </Card>

      <Card>
        <h2 className="mb-2 font-semibold text-zinc-900 dark:text-zinc-50">Step 2 -- clear</h2>
        <ActionForm action={startFreshAction} submitLabel="Clear everything listed" pendingLabel="Clearing…" confirmMessage="Clear all the records listed? This can only be undone from the backup." buttonClassName="rounded-md bg-red-600 px-4 py-2 text-sm font-medium text-white hover:bg-red-700 disabled:opacity-60">
          <fieldset className="flex flex-col gap-1.5 text-sm text-zinc-700 dark:text-zinc-300">
            <legend className="mb-1 font-medium">Also remove (test data)</legend>
            <label className="flex items-center gap-2">
              <input type="checkbox" name="removeCustomers" /> All {master.customers.length} customers, with their contacts, agreed rates and portal logins
            </label>
            <label className="flex items-center gap-2">
              <input type="checkbox" name="removeSuppliers" /> All {master.suppliers.length} suppliers
            </label>
            <label className="flex items-center gap-2">
              <input type="checkbox" name="removeVehicles" /> All {master.vehicles.length} vehicles
            </label>
          </fieldset>
          <fieldset className="flex flex-col gap-1.5 text-sm text-zinc-700 dark:text-zinc-300">
            <legend className="mb-1 font-medium">Numbering</legend>
            <label className="flex items-center gap-2">
              <input type="radio" name="numbering" value="restart" required /> Start again from 1 (everything so far was test data)
            </label>
            <label className="flex items-center gap-2">
              <input type="radio" name="numbering" value="continue" /> Continue from the last number (a real invoice or quotation was already sent)
            </label>
          </fieldset>
          <label className="flex items-center gap-2 text-sm text-zinc-700 dark:text-zinc-300">
            <input type="checkbox" name="savedBackup" required /> I downloaded the backup and saved the file somewhere safe
          </label>
          <label className="flex flex-col gap-1 text-sm text-zinc-700 dark:text-zinc-300">
            Type START FRESH to confirm
            <input name="confirm" required autoComplete="off" className={`${fieldClass} sm:w-60`} />
          </label>
        </ActionForm>
      </Card>
    </div>
  );
}
