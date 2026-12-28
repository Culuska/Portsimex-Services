// Full database backup made inside the app (Settings → Start fresh), in the
// same format as scripts/backup-db.ts, so scripts/restore-db.ts can restore
// it. One consistent snapshot of every table, gzipped.
import { createHash } from "node:crypto";
import { gzipSync } from "node:zlib";
import { prisma } from "@/lib/prisma";
import type { Prisma } from "@/generated/prisma/client";

type Db = Prisma.TransactionClient | typeof prisma;

// Tables whose row counts identify "the data hasn't changed since the backup".
export const FINGERPRINT_TABLES = ["jobs", "service_requests", "quotes", "expense_requests", "expenses", "invoices", "payments", "ledger_lines", "users", "clients", "vendors", "vehicles"];

export async function fingerprint(db: Db): Promise<Record<string, number>> {
  const out: Record<string, number> = {};
  for (const t of FINGERPRINT_TABLES) {
    const r = await db.$queryRawUnsafe<{ n: bigint }[]>(`SELECT count(*) AS n FROM "${t}"`);
    out[t] = Number(r[0].n);
  }
  return out;
}

export function sameFingerprint(a: Record<string, number>, b: Record<string, number>): boolean {
  return FINGERPRINT_TABLES.every((t) => a[t] === b[t]);
}

/** host + database name, as the backup / restore scripts record it. */
export function databaseLabel(): string {
  try {
    const u = new URL(process.env.DATABASE_URL ?? "");
    return `${u.hostname.replace("-pooler", "")}${u.pathname}`;
  } catch {
    return "unknown";
  }
}

export async function makeBackup() {
  return prisma.$transaction(
    async (tx) => {
      const tables = (await tx.$queryRawUnsafe<{ name: string }[]>(`SELECT tablename AS name FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename`)).map((r) => r.name);
      const createdAt = new Date().toISOString();
      const backup = {
        format: "portsimex-backup-v1" as const,
        createdAt,
        database: databaseLabel(),
        migrations: [] as string[],
        sequences: {} as Record<string, number>,
        tables: {} as Record<string, unknown[]>,
      };
      let rows = 0;
      for (const t of tables) {
        const r = await tx.$queryRawUnsafe<{ rows: unknown[] }[]>(`SELECT COALESCE(json_agg(x), '[]'::json) AS rows FROM "${t}" x`);
        backup.tables[t] = r[0].rows;
        rows += r[0].rows.length;
      }
      const seqs = await tx.$queryRawUnsafe<{ name: string }[]>(`SELECT sequencename AS name FROM pg_sequences WHERE schemaname = 'public'`);
      for (const s of seqs) {
        const v = await tx.$queryRawUnsafe<{ last_value: bigint | null; is_called: boolean }[]>(`SELECT last_value, is_called FROM "${s.name}"`);
        backup.sequences[s.name] = v[0].is_called ? Number(v[0].last_value) : 0;
      }
      backup.migrations = ((backup.tables["_prisma_migrations"] ?? []) as { migration_name: string; finished_at: string | null }[])
        .filter((m) => m.finished_at)
        .map((m) => m.migration_name)
        .sort();
      const print = await fingerprint(tx);
      const bytes = gzipSync(Buffer.from(JSON.stringify(backup)));
      const sha = createHash("sha256").update(bytes).digest("hex");
      const fileName = `portsimex-backup-${createdAt.replace(/[:.]/g, "-").slice(0, 19)}.json.gz`;
      return { bytes, sha, fileName, createdAt, tables: tables.length, rows, fingerprint: print };
    },
    { isolationLevel: "RepeatableRead", timeout: 120_000, maxWait: 20_000 },
  );
}

// A backup older than this is not accepted by the clean-up.
export const BACKUP_VALID_HOURS = 6;

/** This user's latest backup download and whether the clean-up would accept it now. */
export async function backupStatus(userId: string) {
  const last = await prisma.auditLog.findFirst({ where: { action: "BACKUP_DOWNLOADED", actorId: userId }, orderBy: { createdAt: "desc" } });
  const saved = (last?.after ?? null) as { fileName?: string; sha256?: string; fingerprint?: Record<string, number> } | null;
  const fresh = !!last && Date.now() - last.createdAt.getTime() < BACKUP_VALID_HOURS * 3_600_000;
  const unchanged = !!saved?.fingerprint && sameFingerprint(saved.fingerprint, await fingerprint(prisma));
  return { last, saved, ok: fresh && unchanged, stale: !!last && !fresh, changed: !!last && fresh && !unchanged };
}
