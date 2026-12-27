// The exemption route's ministries come from Government offices: the admin
// marks offices as Foreign Affairs (first), a line ministry, or the Ministry
// of Finance (final). The standard ones are added once if missing.
import type { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { DEFAULT_LINE_MINISTRIES, MINISTRY_NAMES } from "@/lib/exemption-procedure";

type Db = Prisma.TransactionClient | typeof prisma;

const STANDARD: { name: string; role: "FIRST" | "LINE" | "FINAL" }[] = [
  { name: MINISTRY_NAMES.FOREIGN_AFFAIRS, role: "FIRST" },
  ...DEFAULT_LINE_MINISTRIES.map((name) => ({ name, role: "LINE" as const })),
  { name: MINISTRY_NAMES.FINANCE, role: "FINAL" },
];

export async function ensureExemptionOffices(db: Db = prisma) {
  const offices = await db.governmentAgency.findMany({ select: { id: true, name: true, exemptionRole: true } });
  // Already set up (any office has a role): leave the admin's choices alone.
  if (offices.some((o) => o.exemptionRole)) return;
  for (const s of STANDARD) {
    const same = offices.find((o) => o.name.trim().toLowerCase() === s.name.toLowerCase());
    if (same) await db.governmentAgency.update({ where: { id: same.id }, data: { exemptionRole: s.role } });
    else await db.governmentAgency.create({ data: { name: s.name, exemptionRole: s.role, services: "Duty / tax exemption" } });
  }
}

/** Line ministries offered on a job's route (active offices marked "line ministry"). */
export async function lineMinistries(db: Db = prisma): Promise<string[]> {
  await ensureExemptionOffices(db);
  const rows = await db.governmentAgency.findMany({ where: { active: true, exemptionRole: "LINE" }, orderBy: { name: "asc" }, select: { name: true } });
  return rows.map((r) => r.name.trim());
}
