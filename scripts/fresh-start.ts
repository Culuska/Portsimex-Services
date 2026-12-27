// Fresh start before launch: clears every operational and financial
// transaction, keeps users, roles, settings and master data.
//
// STEP A -- report only (default). Changes nothing:
//   npx tsx scripts/fresh-start.ts
//
// STEP B -- only after the owner approved the plan in writing and a backup
// made by scripts/backup-db.ts passed its check:
//   npx tsx scripts/fresh-start.ts --execute --backup=backups/<file>.json.gz --continue-numbering
//   (or --restart-numbering, only if every old record was test data)
// It asks you to type START FRESH. Everything happens in one transaction:
// if anything fails, nothing is deleted. Files attached to the cleared
// records are deleted from private storage afterwards.
//
// Uses DATABASE_URL (and the Blob tokens, for files) from .env.
import "dotenv/config";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { createInterface } from "node:readline/promises";
import { del } from "@vercel/blob";
import { PrismaClient } from "../src/generated/prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import { executeFreshStart, filesToDelete, freshStartReport, type FreshStartReport } from "../src/lib/fresh-start";

const url = process.env.DATABASE_URL;
if (!url) {
  console.error("DATABASE_URL is missing. Get it with:  npx vercel env pull .env --environment=production");
  process.exit(1);
}
const u = new URL(url);
const database = `${u.hostname}${u.pathname}`;
const args = process.argv.slice(2);
const flag = (name: string) => args.includes(`--${name}`);
const value = (name: string) => args.find((a) => a.startsWith(`--${name}=`))?.split("=").slice(1).join("=");

const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: url }) });

function print(r: FreshStartReport) {
  const pad = (s: string, n: number) => (s.length >= n ? s : s + " ".repeat(n - s.length));
  console.log(`\nDATABASE: ${database}\n`);
  console.log("WILL BE CLEARED (in this order)");
  console.log(pad("  Table", 32) + pad("Rows", 8) + "What");
  for (const t of r.clear) console.log(pad(`  ${t.table}`, 32) + pad(String(t.count), 8) + t.what + (t.files ? `  [files: ${t.files}]` : ""));
  console.log(`  -> ${r.clear.reduce((s, t) => s + t.count, 0)} rows; ${r.files} attached file(s) in storage\n`);
  console.log("KEPT UNCHANGED");
  for (const t of r.keep) console.log(pad(`  ${t.table}`, 32) + pad(String(t.count), 8) + t.what);
  console.log(`\nHISTORY LOG (audit_logs): ${r.audit.remove} entries about transactions removed, ${r.audit.keep} kept`);
  for (const m of r.audit.byModule) console.log(`  ${pad(m.module, 22)} ${pad(String(m.count), 6)} ${m.action === "remove" ? "remove" : "keep"}`);
  console.log("  (entries linked to a job are removed whatever their module)");
  console.log(`\nMANUAL JOURNAL ENTRIES: ${r.manualJournal.length}${r.manualJournal.length ? " -- check: are any of these real opening balances?" : ""}`);
  for (const m of r.manualJournal) console.log(`  ${m.date.toISOString().slice(0, 10)}  ${m.amount.toFixed(2)}  ${m.memo ?? ""}`);
  console.log(`\nNUMBER COUNTERS (continue = keep counting; restart = back to 1):`);
  for (const c of r.counters) console.log(`  ${pad(c.key, 22)} last used ${c.value}`);
  console.log(`\nCUSTOMERS KEPT (${r.customers.length}) -- with their old jobs / invoices that will be cleared:`);
  for (const c of r.customers) console.log(`  ${pad(c.name, 36)} ${pad(c.mnemonic, 7)} jobs ${pad(String(c.jobs), 4)} invoices ${c.invoices}`);
  console.log("");
}

async function verifyBackup(file: string) {
  if (!existsSync(file)) throw new Error(`Backup file not found: ${file}`);
  const bytes = readFileSync(file);
  const shaFile = `${file}.sha256`;
  if (!existsSync(shaFile)) throw new Error(`Checksum file missing: ${shaFile}`);
  const expected = readFileSync(shaFile, "utf8").split(/\s+/)[0];
  const actual = createHash("sha256").update(bytes).digest("hex");
  if (expected !== actual) throw new Error("The backup file does not match its checksum -- it may be damaged. Make a new backup.");
  const backup = JSON.parse(gunzipSync(bytes).toString()) as { format: string; createdAt: string; database: string; tables: Record<string, unknown[]> };
  if (backup.format !== "portsimex-backup-v1") throw new Error("Not a Portsimex backup file.");
  if (backup.database !== database) throw new Error(`The backup is of ${backup.database}, not ${database}.`);
  const ageHours = (Date.now() - new Date(backup.createdAt).getTime()) / 3_600_000;
  if (ageHours > 6) throw new Error(`The backup is ${ageHours.toFixed(1)} hours old. Make a fresh one right before the clean-up.`);
  for (const t of ["jobs", "invoices", "payments", "expenses", "ledger_lines", "users", "clients"]) {
    const live = await prisma.$queryRawUnsafe<{ n: bigint }[]>(`SELECT count(*) AS n FROM "${t}"`);
    if (Number(live[0].n) !== (backup.tables[t]?.length ?? -1)) throw new Error(`"${t}" changed since the backup was made. Make a new backup.`);
  }
  return { file, sha: actual, createdAt: backup.createdAt };
}

async function main() {
  const report = await freshStartReport(prisma);
  print(report);
  if (!flag("execute")) {
    console.log("REPORT ONLY -- nothing was changed. Send this report to approve the plan.");
    return;
  }

  const restart = flag("restart-numbering");
  if (restart === flag("continue-numbering")) throw new Error("Choose one: --continue-numbering or --restart-numbering.");
  const backupFile = value("backup");
  if (!backupFile) throw new Error("--backup=<file> is required (made by scripts/backup-db.ts).");
  const backup = await verifyBackup(backupFile);
  console.log(`Backup checked: ${backup.file} (made ${backup.createdAt}, SHA-256 ${backup.sha.slice(0, 16)}…)`);

  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const answer = (await rl.question(`\nType START FRESH to clear the transactions listed above on ${database}: `)).trim();
  rl.close();
  if (answer !== "START FRESH") {
    console.log("Cancelled -- nothing was changed.");
    return;
  }

  const files = await filesToDelete(prisma);
  mkdirSync("backups", { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
  writeFileSync(`backups/fresh-start-files-${stamp}.txt`, files.join("\n") + "\n");

  const cleared = report.clear.reduce((s, t) => s + t.count, 0);
  await prisma.$transaction(
    async (tx) => {
      await executeFreshStart(tx, { restartNumbering: restart });
      await tx.auditLog.create({
        data: {
          action: "FRESH_START",
          module: "Security",
          entityType: "AppSettings",
          entityId: "default",
          actorName: "Fresh-start script",
          message: `Fresh start before launch: ${cleared} transaction rows and ${report.audit.remove} history entries cleared; numbering ${restart ? "restarted at 1" : "continues"}. Backup ${backup.file.split("/").pop()} (SHA-256 ${backup.sha}).`,
          after: { cleared: Object.fromEntries(report.clear.map((t) => [t.table, t.count])), auditRemoved: report.audit.remove, backup: backup.file, sha256: backup.sha },
        },
      });
    },
    { timeout: 300_000 },
  );
  console.log(`\nDatabase cleared (${cleared} rows). Numbering ${restart ? "restarts at 1" : "continues from the last number"}.`);

  // Files last: the database is already clean, so a storage hiccup only leaves unused files behind.
  let deleted = 0;
  const failed: string[] = [];
  for (const f of files) {
    const host = new URL(f).hostname;
    const token = host.includes(".private.") ? process.env.PRIVATE_BLOB_READ_WRITE_TOKEN : process.env.BLOB_READ_WRITE_TOKEN;
    try {
      if (!token) throw new Error("no storage token in .env");
      await del(f, { token });
      deleted++;
    } catch {
      failed.push(f);
    }
  }
  if (failed.length) writeFileSync(`backups/fresh-start-files-failed-${stamp}.txt`, failed.join("\n") + "\n");
  console.log(`Files: ${deleted} deleted from storage${failed.length ? `, ${failed.length} not deleted (listed in backups/fresh-start-files-failed-${stamp}.txt)` : ""}.`);

  const after = await freshStartReport(prisma);
  const left = after.clear.filter((t) => t.count > 0);
  console.log(left.length ? `CHECK FAILED: rows remain in ${left.map((t) => t.table).join(", ")}` : "Check: every transaction table is empty; kept tables unchanged.");
  for (const k of after.keep) {
    const was = report.keep.find((x) => x.table === k.table)?.count;
    if (was !== k.count) console.log(`  NOTE ${k.table}: ${was} -> ${k.count}`);
  }
}

main()
  .catch((e) => {
    console.error("\nStopped -- nothing was changed by this step:", e instanceof Error ? e.message : e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
