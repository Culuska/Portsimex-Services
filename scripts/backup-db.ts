// Full backup of the database to a file on this computer, then a check that
// the file is complete. Writes nothing to the database.
//
//   npx tsx scripts/backup-db.ts
//
// Uses DATABASE_URL from .env (production: npx vercel env pull .env
// --environment=production). The file lands in backups/ -- it holds every
// table, including customer details and password hashes, so keep it
// private and never put it in Git (backups/ is git-ignored).
import "dotenv/config";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { gunzipSync, gzipSync } from "node:zlib";
import { Client } from "pg";

const url = process.env.DATABASE_URL;
if (!url) {
  console.error("DATABASE_URL is missing. Get it with:  npx vercel env pull .env --environment=production");
  process.exit(1);
}

type Backup = {
  format: "portsimex-backup-v1";
  createdAt: string;
  database: string;
  migrations: string[];
  sequences: Record<string, number>;
  tables: Record<string, unknown[]>;
};

async function main() {
  const db = new Client({ connectionString: url });
  await db.connect();
  const u = new URL(url!);
  try {
    const tables = (
      await db.query<{ name: string }>(`SELECT tablename AS name FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename`)
    ).rows.map((r) => r.name);
    const backup: Backup = { format: "portsimex-backup-v1", createdAt: new Date().toISOString(), database: `${u.hostname}${u.pathname}`, migrations: [], sequences: {}, tables: {} };
    // One snapshot for every table, so the copy is consistent.
    await db.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
    for (const t of tables) {
      const r = await db.query<{ rows: unknown[] }>(`SELECT COALESCE(json_agg(x), '[]'::json) AS rows FROM "${t}" x`);
      backup.tables[t] = r.rows[0].rows;
    }
    const seqs = await db.query<{ name: string }>(`SELECT sequencename AS name FROM pg_sequences WHERE schemaname = 'public'`);
    for (const s of seqs.rows) {
      const v = await db.query<{ last_value: string | null; is_called: boolean }>(`SELECT last_value, is_called FROM "${s.name}"`);
      backup.sequences[s.name] = v.rows[0].is_called ? Number(v.rows[0].last_value) : 0;
    }
    backup.migrations = ((backup.tables["_prisma_migrations"] ?? []) as { migration_name: string; finished_at: string | null }[]).filter((m) => m.finished_at).map((m) => m.migration_name).sort();
    await db.query("COMMIT");

    mkdirSync("backups", { recursive: true });
    const stamp = backup.createdAt.replace(/[:.]/g, "-").slice(0, 19);
    const file = `backups/portsimex-backup-${stamp}.json.gz`;
    const bytes = gzipSync(Buffer.from(JSON.stringify(backup)));
    writeFileSync(file, bytes);
    const sha = createHash("sha256").update(bytes).digest("hex");
    writeFileSync(`${file}.sha256`, `${sha}  ${file.split("/").pop()}\n`);

    // Check: read the file back and compare every table's row count with the database.
    const back = JSON.parse(gunzipSync(readFileSync(file)).toString()) as Backup;
    let bad = 0;
    let rows = 0;
    for (const t of tables) {
      const live = Number((await db.query<{ n: string }>(`SELECT count(*) AS n FROM "${t}"`)).rows[0].n);
      const saved = back.tables[t]?.length ?? -1;
      rows += saved;
      if (live !== saved) {
        bad++;
        console.log(`  MISMATCH ${t}: database ${live}, backup ${saved} (someone may have saved data during the backup -- run it again)`);
      }
    }
    console.log(`\nDatabase: ${backup.database}`);
    console.log(`Backup:   ${file}  (${(bytes.length / 1024).toFixed(0)} KB, ${tables.length} tables, ${rows} rows)`);
    console.log(`SHA-256:  ${sha}`);
    console.log(bad === 0 ? "Check:    OK -- every table's row count matches the database." : `Check:    ${bad} table(s) differ -- do NOT use this backup; run again.`);
    if (bad) process.exitCode = 1;
  } finally {
    await db.end();
  }
}

main().catch((e) => {
  console.error("Backup failed:", e instanceof Error ? e.message : e);
  process.exitCode = 1;
});
