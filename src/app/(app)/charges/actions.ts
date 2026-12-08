"use server";

import { z } from "zod";
import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/prisma";
import { requirePermission } from "@/lib/session";
import { audit } from "@/lib/audit";
import { CHARGE_GROUPS } from "@/lib/charge-rules";

type State = { error: string | null };

const optionalNumber = (max: number, label: string) =>
  z.union([z.literal(""), z.coerce.number().min(0, `${label} can't be negative`).max(max, `${label} is too large`)]);

const schema = z.object({
  name: z.string().trim().min(2, "Name the charge").max(120),
  group: z.enum(CHARGE_GROUPS),
  vendorId: z.string(),
  markupPercent: optionalNumber(1000, "Markup"),
  fixedPrice: optionalNumber(10_000_000, "Price"),
  active: z.boolean(),
});

function parse(formData: FormData) {
  return schema.safeParse({
    name: formData.get("name") ?? "",
    group: formData.get("group") ?? "OTHER",
    vendorId: formData.get("vendorId") ?? "",
    markupPercent: String(formData.get("markupPercent") ?? "").trim(),
    fixedPrice: String(formData.get("fixedPrice") ?? "").trim(),
    // The edit form sends a hidden "off" plus "on" when ticked; the add form sends neither.
    active: formData.getAll("active").length ? formData.getAll("active").includes("on") : true,
  });
}

function codeFor(name: string, taken: Set<string>) {
  const base = name.toUpperCase().replace(/[^A-Z0-9]+/g, "_").replace(/^_|_$/g, "").slice(0, 24) || "CHARGE";
  let code = base;
  for (let i = 2; taken.has(code); i++) code = `${base}_${i}`;
  return code;
}

export async function addChargeAction(_prev: State, formData: FormData): Promise<State> {
  const user = await requirePermission("catalog.manage");
  const parsed = parse(formData);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Invalid input" };
  const d = parsed.data;
  const taken = new Set((await prisma.chargeType.findMany({ select: { code: true } })).map((c) => c.code));
  await prisma.$transaction(async (tx) => {
    const c = await tx.chargeType.create({
      data: {
        code: codeFor(d.name, taken),
        name: d.name,
        group: d.group,
        vendorId: d.vendorId || null,
        markupPercent: d.markupPercent === "" ? null : d.markupPercent,
        fixedPrice: d.fixedPrice === "" ? null : d.fixedPrice,
        sortOrder: 100,
      },
    });
    await audit(tx, user, { action: "CHARGE_TYPE_ADDED", module: "Charges", entityType: "ChargeType", entityId: c.id, reference: c.code, message: `Charge "${c.name}" added.` });
  });
  revalidatePath("/charges");
  return { error: null };
}

export async function updateChargeAction(id: string, _prev: State, formData: FormData): Promise<State> {
  const user = await requirePermission("catalog.manage");
  const parsed = parse(formData);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Invalid input" };
  const d = parsed.data;
  const before = await prisma.chargeType.findUniqueOrThrow({ where: { id } });
  await prisma.$transaction(async (tx) => {
    const after = await tx.chargeType.update({
      where: { id },
      data: {
        name: d.name,
        group: d.group,
        vendorId: d.vendorId || null,
        markupPercent: d.markupPercent === "" ? null : d.markupPercent,
        fixedPrice: d.fixedPrice === "" ? null : d.fixedPrice,
        active: d.active,
      },
    });
    await audit(tx, user, {
      action: "CHARGE_TYPE_UPDATED",
      module: "Charges",
      entityType: "ChargeType",
      entityId: id,
      reference: before.code,
      before: { name: before.name, vendorId: before.vendorId, markupPercent: before.markupPercent?.toString() ?? null, fixedPrice: before.fixedPrice?.toString() ?? null, active: before.active },
      after: { name: after.name, vendorId: after.vendorId, markupPercent: after.markupPercent?.toString() ?? null, fixedPrice: after.fixedPrice?.toString() ?? null, active: after.active },
      message: `Charge "${after.name}" updated.`,
    });
  });
  revalidatePath("/charges");
  return { error: null };
}
