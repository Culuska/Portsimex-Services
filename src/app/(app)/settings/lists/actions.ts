"use server";

import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/prisma";
import { requirePermission } from "@/lib/session";
import { audit } from "@/lib/audit";
import { OPTION_LISTS } from "@/lib/service-forms";

type State = { error: string | null };

export async function addListItemAction(listKey: string, _prev: State, formData: FormData): Promise<State> {
  const user = await requirePermission("catalog.manage");
  if (!OPTION_LISTS[listKey]) return { error: "Unknown list." };
  const value = String(formData.get("value") ?? "").trim().slice(0, 120);
  if (!value) return { error: "Type the new choice." };
  const existing = await prisma.optionListItem.findUnique({ where: { listKey_value: { listKey, value } } });
  if (existing?.active) return { error: `"${value}" is already in the list.` };
  const last = await prisma.optionListItem.aggregate({ where: { listKey }, _max: { sortOrder: true } });
  await prisma.$transaction(async (tx) => {
    if (existing) await tx.optionListItem.update({ where: { id: existing.id }, data: { active: true } });
    else await tx.optionListItem.create({ data: { listKey, value, label: value, sortOrder: (last._max.sortOrder ?? 0) + 1 } });
    await audit(tx, user, { action: "LIST_ITEM_ADDED", module: "Service Catalog", entityType: "OptionList", entityId: listKey, message: `"${value}" added to ${OPTION_LISTS[listKey].label}.` });
  });
  revalidatePath("/settings/lists");
  return { error: null };
}

export async function toggleListItemAction(id: string): Promise<State> {
  const user = await requirePermission("catalog.manage");
  const item = await prisma.optionListItem.findUniqueOrThrow({ where: { id } });
  await prisma.$transaction(async (tx) => {
    await tx.optionListItem.update({ where: { id }, data: { active: !item.active } });
    await audit(tx, user, {
      action: item.active ? "LIST_ITEM_REMOVED" : "LIST_ITEM_RESTORED",
      module: "Service Catalog",
      entityType: "OptionList",
      entityId: item.listKey,
      message: `"${item.value}" ${item.active ? "removed from" : "put back in"} ${OPTION_LISTS[item.listKey]?.label ?? item.listKey}. Orders already saved keep it.`,
    });
  });
  revalidatePath("/settings/lists");
  return { error: null };
}
