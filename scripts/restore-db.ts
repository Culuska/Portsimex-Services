// Proves a backup can be restored: loads it into a SEPARATE, empty database
// and compares every table's row count. Never touches DATABASE_URL.
//
//   set TARGET_DATABASE_URL=<an empty database with the same migrations>
//   npx tsx scripts/restore-db.ts backups/portsimex-backup-....json.gz
//
// The target must already have the app's tables (run
// "npx prisma migrate deploy" against it first) and no users or work in it;
// the defaults its setup added are replaced by the backup's rows.
import "dotenv/config";
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { Client } from "pg";

const file = process.argv[2];
const target = process.env.TARGET_DATABASE_URL;
if (!file || !target) {
  console.error("Usage: TARGET_DATABASE_URL=<empty database> npx tsx scripts/restore-db.ts <backup file>");
  process.exit(1);
}
const same = (a?: string, b?: string) => {
  if (!a || !b) return false;
  const x = new URL(a);
  const y = new URL(b);
  return x.hostname === y.hostname && x.port === y.port && x.pathname === y.pathname;
};
if (same(target, process.env.DATABASE_URL)) {
  console.error("TARGET_DATABASE_URL is the live database. Restore checks only run into a separate, empty database.");
  process.exit(1);
}

type Backup = { format: string; createdAt: string; migrations: string[]; sequences: Record<string, number>; tables: Record<string, unknown[]> };

async function main() {
  const backup = JSON.parse(gunzipSync(readFileSync(file)).toString()) as Backup;
  if (backup.format !== "portsimex-backup-v1") throw new Error("Not a Portsimex backup file.");
  const db = new Client({ connectionString: target });
  await db.connect();
  try {
    const tables = (await db.query<{ name: string }>(`SELECT tablename AS name FROM pg_tables WHERE schemaname = 'public'`)).rows.map((r) => r.name);
    const missing = Object.keys(backup.tables).filter((t) => !tables.includes(t));
    if (missing.length) throw new Error(`The target database is missing tables (${missing.join(", ")}). Run "npx prisma migrate deploy" against it first.`);
    // A fresh database may hold the defaults its migrations add (settings,
    // chart of accounts); anything with users or work in it is refused.
    for (const t of ["users", "clients", "jobs", "invoices", "ledger_lines"]) {
      const n = Number((await db.query<{ n: string }>(`SELECT count(*) AS n FROM "${t}"`)).rows[0].n);
      if (n > 0) throw new Error(`The target database is not empty ("${t}" has ${n} rows). Use a new, empty database.`);
    }
    // Parents before children, from the target's foreign keys. A loop
    // (users <-> customers) is broken on an optional link: that column is
    // loaded empty first and filled in once every row is there.
    const fks = (
      await db.query<{ child: string; parent: string; cols: string[]; nullable: boolean }>(
        `SELECT c.conrelid::regclass::text AS child, c.confrelid::regclass::text AS parent,
                array_agg(a.attname::text) AS cols, bool_and(NOT a.attnotnull) AS nullable
           FROM pg_constraint c JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = ANY (c.conkey)
          WHERE c.contype = 'f' GROUP BY c.oid, c.conrelid, c.confrelid`,
      )
    ).rows.map((r) => ({ child: r.child.replace(/"/g, ""), parent: r.parent.replace(/"/g, ""), cols: r.cols, nullable: r.nullable }));
    const immutable = new Set(["audit_logs", "ledger_lines", "ledger_transactions"]);
    const deferred: { table: string; cols: string[] }[] = [];
    const active = fks.filter((f) => f.child !== f.parent);
    const order: string[] = [];
    const pending = new Set(Object.keys(backup.tables).filter((t) => t !== "_prisma_migrations"));
    while (pending.size) {
      const ready = [...pending].filter((t) => !active.some((f) => f.child === t && pending.has(f.parent)));
      if (ready.length === 0) {
        const edge = active.find((f) => pending.has(f.child) && pending.has(f.parent) && f.nullable && !immutable.has(f.child));
        if (!edge) throw new Error(`Circular foreign keys between: ${[...pending].join(", ")}`);
        deferred.push({ table: edge.child, cols: edge.cols });
        active.splice(active.indexOf(edge), 1);
        continue;
      }
      for (const t of ready.sort()) {
        order.push(t);
        pending.delete(t);
      }
    }
    await db.query("BEGIN");
    await db.query(`TRUNCATE ${order.map((t) => `"${t}"`).join(", ")}`);
    for (const t of order) {
      const later = deferred.filter((d) => d.table === t).flatMap((d) => d.cols);
      const rows = backup.tables[t].map((r) => (later.length ? { ...(r as object), ...Object.fromEntries(later.map((c) => [c, null])) } : r));
      if (rows.length) await db.query(`INSERT INTO "${t}" SELECT * FROM json_populate_recordset(NULL::"${t}", $1::json)`, [JSON.stringify(rows)]);
    }
    for (const d of deferred) {
      const rows = (backup.tables[d.table] as Record<string, unknown>[]).filter((r) => d.cols.some((c) => r[c] !== null));
      for (const r of rows) {
        const sets = d.cols.map((c, i) => `"${c}" = $${i + 2}`).join(", ");
        await db.query(`UPDATE "${d.table}" SET ${sets} WHERE id = $1`, [r.id, ...d.cols.map((c) => r[c])]);
      }
    }
    for (const [seq, value] of Object.entries(backup.sequences)) {
      if (value > 0) await db.query(`SELECT setval('"${seq}"', $1, true)`, [value]);
    }
    await db.query("COMMIT");
    let bad = 0;
    for (const t of order) {
      const n = Number((await db.query<{ n: string }>(`SELECT count(*) AS n FROM "${t}"`)).rows[0].n);
      if (n !== backup.tables[t].length) {
        bad++;
        console.log(`  MISMATCH ${t}: restored ${n}, backup ${backup.tables[t].length}`);
      }
    }
    console.log(bad === 0 ? `Restore check OK: ${order.length} tables restored from ${file} (backup of ${backup.createdAt}).` : `Restore check FAILED for ${bad} table(s).`);
    if (bad) process.exitCode = 1;
  } catch (e) {
    await db.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    await db.end();
  }
}

main().catch((e) => {
  console.error("Restore check failed:", e instanceof Error ? e.message : e);
  process.exitCode = 1;
});
