"use server";

import { revalidatePath } from "next/cache";
import { del } from "@vercel/blob";
import { prisma } from "@/lib/prisma";
import { requireSuperAdmin } from "@/lib/session";
import { audit } from "@/lib/audit";
import { backupStatus, BACKUP_VALID_HOURS } from "@/lib/db-backup";
import { executeFreshStart, executeRemovals, filesToDelete, freshStartReport, masterLists, removalFiles, type Removals } from "@/lib/fresh-start";

type State = { error: string | null };


/** Settings → Start fresh, step 2: clear the transactions (and, if ticked, the master data). */
export async function startFreshAction(_prev: State, fd: FormData): Promise<State> {
  const user = await requireSuperAdmin();
  if (String(fd.get("confirm") ?? "").trim() !== "START FRESH") return { error: "Type START FRESH (in capitals) to confirm." };
  if (fd.get("savedBackup") !== "on") return { error: "Tick the box to confirm you saved the backup file." };
  const numbering = String(fd.get("numbering") ?? "");
  if (numbering !== "restart" && numbering !== "continue") return { error: "Choose how numbering continues." };

  // The backup: downloaded by this Super Admin recently, and nothing has changed since.
  const backup = await backupStatus(user.id);
  const saved = backup.saved;
  if (!backup.last || backup.stale || !saved) return { error: `Download the backup first (step 1). It must be less than ${BACKUP_VALID_HOURS} hours old.` };
  if (!backup.ok) return { error: "Data has changed since your backup -- download a new backup, then try again." };

  const report = await freshStartReport(prisma);
  const master = await masterLists(prisma);
  const removals: Removals = {
    customers: fd.get("removeCustomers") === "on" ? master.customers : [],
    suppliers: fd.get("removeSuppliers") === "on" ? master.suppliers : [],
    vehicles: fd.get("removeVehicles") === "on" ? master.vehicles : [],
  };
  const files = [...(await filesToDelete(prisma)), ...(await removalFiles(prisma, removals))];
  const cleared = report.clear.reduce((s, t) => s + t.count, 0);
  const restart = numbering === "restart";

  try {
    await prisma.$transaction(
      async (tx) => {
        await executeFreshStart(tx, { restartNumbering: restart });
        await executeRemovals(tx, removals);
        await audit(tx, user, {
          action: "FRESH_START",
          module: "Security",
          entityType: "AppSettings",
          entityId: "default",
          message: `Fresh start: ${cleared} transaction rows and ${report.audit.remove} history entries cleared; numbering ${restart ? "restarted at 1" : "continues"}; removed ${removals.customers.length} customer(s), ${removals.suppliers.length} supplier(s), ${removals.vehicles.length} vehicle(s). Backup ${saved.fileName} (SHA-256 ${saved.sha256}).`,
          after: {
            cleared: Object.fromEntries(report.clear.map((t) => [t.table, t.count])),
            removed: { customers: removals.customers.map((c) => `${c.code} ${c.name}`), suppliers: removals.suppliers.map((s) => s.name), vehicles: removals.vehicles.map((v) => v.code) },
            backup: saved.fileName ?? null,
            sha256: saved.sha256 ?? null,
          },
        });
      },
      { timeout: 120_000, maxWait: 20_000 },
    );
  } catch (e) {
    return { error: `Nothing was changed -- the clean-up stopped: ${e instanceof Error ? e.message : String(e)}` };
  }

  // Files last: the database is already clean, so a storage hiccup only leaves unused files behind.
  let failed = 0;
  for (const f of files) {
    try {
      const token = new URL(f).hostname.includes(".private.") ? process.env.PRIVATE_BLOB_READ_WRITE_TOKEN : process.env.BLOB_READ_WRITE_TOKEN;
      if (!token) throw new Error("no token");
      await del(f, { token });
    } catch {
      failed++;
    }
  }
  if (failed) {
    await audit(prisma, user, { action: "FRESH_START_FILES", module: "Security", entityType: "AppSettings", entityId: "default", message: `Fresh start: ${failed} of ${files.length} attached file(s) could not be deleted from storage.` });
  }
  revalidatePath("/", "layout");
  return { error: null };
}
