// Settings → Start fresh, step 1: the Super Admin downloads a full backup.
// The download is recorded in History with its checksum and row counts,
// which the clean-up then checks (recent, and nothing changed since).
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/session";
import { isSuperAdmin } from "@/lib/roles";
import { audit } from "@/lib/audit";
import { makeBackup } from "@/lib/db-backup";

export const maxDuration = 120;
export const dynamic = "force-dynamic";

export async function GET() {
  const user = await getCurrentUser();
  if (!user || !isSuperAdmin(user.role)) return new NextResponse("Not found", { status: 404 });
  const b = await makeBackup();
  await audit(prisma, user, {
    action: "BACKUP_DOWNLOADED",
    module: "Security",
    entityType: "AppSettings",
    entityId: "default",
    message: `Full database backup downloaded: ${b.fileName} (${b.tables} tables, ${b.rows} rows, SHA-256 ${b.sha}).`,
    after: { fileName: b.fileName, sha256: b.sha, createdAt: b.createdAt, rows: b.rows, fingerprint: b.fingerprint },
  });
  return new NextResponse(new Uint8Array(b.bytes), {
    headers: {
      "Content-Type": "application/gzip",
      "Content-Disposition": `attachment; filename="${b.fileName}"`,
      "Cache-Control": "no-store",
      "X-Backup-SHA256": b.sha,
    },
  });
}
