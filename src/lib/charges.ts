// The charge catalog in the database: created on first use with ARIMAS
// (airport) and ALPERAK (seaport) as default providers.
import { prisma } from "@/lib/prisma";
import { DEFAULT_CHARGES, DEFAULT_PROVIDERS } from "@/lib/charge-rules";

export async function ensureChargeCatalog() {
  if ((await prisma.chargeType.count()) > 0) return;
  const providerIds: Record<string, string> = {};
  for (const [key, p] of Object.entries(DEFAULT_PROVIDERS)) {
    const existing = await prisma.vendor.findFirst({ where: { name: { equals: p.name, mode: "insensitive" } } });
    providerIds[key] = existing?.id ?? (await prisma.vendor.create({ data: { name: p.name, service: p.service } })).id;
  }
  await prisma.chargeType.createMany({
    data: DEFAULT_CHARGES.map((c, i) => ({
      code: c.code,
      name: c.name,
      group: c.group,
      vendorId: c.provider ? providerIds[c.provider] : null,
      markupPercent: c.markupPercent ?? null,
      sortOrder: i,
    })),
    skipDuplicates: true,
  });
}

export async function chargeCatalog(activeOnly = true) {
  await ensureChargeCatalog();
  return prisma.chargeType.findMany({
    where: activeOnly ? { active: true } : {},
    orderBy: [{ group: "asc" }, { sortOrder: "asc" }, { name: "asc" }],
    include: { vendor: { select: { id: true, name: true } } },
  });
}
