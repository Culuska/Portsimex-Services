"use server";

import { z } from "zod";
import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/prisma";
import bcrypt from "bcryptjs";
import { requirePermission, requireSuperAdmin } from "@/lib/session";
import { audit } from "@/lib/audit";
import { wipeTestData } from "@/lib/test-data";

const schema = z.object({
  expenseApprovalThreshold: z.coerce.number().min(0, "The approval threshold can't be negative"),
  paymentAuthorizationThreshold: z.coerce.number().min(0, "The authorization threshold can't be negative"),
  sessionHours: z.coerce.number().int().min(1, "Sessions last at least 1 hour").max(720, "Sessions last at most 30 days (720 hours)"),
  invoiceApprovalThreshold: z.union([z.literal(""), z.coerce.number().min(0, "The invoice approval amount can't be negative")]),
});

export async function saveSettingsAction(_prev: { error: string | null }, formData: FormData): Promise<{ error: string | null }> {
  const me = await requirePermission("settings.manage");
  const parsed = schema.safeParse({ ...Object.fromEntries(formData), invoiceApprovalThreshold: String(formData.get("invoiceApprovalThreshold") ?? "").trim() });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Invalid input" };
  const data = {
    ...parsed.data,
    invoiceApprovalThreshold: parsed.data.invoiceApprovalThreshold === "" ? null : parsed.data.invoiceApprovalThreshold,
    requireMfaForManagers: formData.get("requireMfaForManagers") === "on",
  };
  if (data.requireMfaForManagers && !me.mfaEnabled) {
    return { error: "Turn on two-factor login for your own account first (My account), so you don't lock yourself out of these settings." };
  }
  await prisma.$transaction(async (tx) => {
    const before = await tx.appSettings.upsert({ where: { id: "default" }, update: {}, create: { id: "default" } });
    await tx.appSettings.update({ where: { id: "default" }, data });
    await audit(tx, me, {
      action: "SETTINGS_UPDATED",
      module: "Security",
      entityType: "AppSettings",
      entityId: "default",
      message: `${me.name} changed the approval and security settings.`,
      before: {
        expenseApprovalThreshold: before.expenseApprovalThreshold.toString(),
        paymentAuthorizationThreshold: before.paymentAuthorizationThreshold.toString(),
        sessionHours: before.sessionHours,
        requireMfaForManagers: before.requireMfaForManagers,
        invoiceApprovalThreshold: before.invoiceApprovalThreshold?.toString() ?? null,
      },
      after: {
        ...data,
        expenseApprovalThreshold: String(data.expenseApprovalThreshold),
        paymentAuthorizationThreshold: String(data.paymentAuthorizationThreshold),
        invoiceApprovalThreshold: data.invoiceApprovalThreshold === null ? null : String(data.invoiceApprovalThreshold),
      },
    });
  });
  revalidatePath("/settings");
  return { error: null };
}

// ---------------------------------------------------------------------------
// Clearing test data (Super Admin only, before going live)
// ---------------------------------------------------------------------------

export async function clearTestDataAction(_prev: { error: string | null; done?: boolean }, formData: FormData): Promise<{ error: string | null; done?: boolean }> {
  const me = await requireSuperAdmin();
  if (String(formData.get("confirm") ?? "").trim() !== "CLEAR") return { error: 'Type CLEAR (in capitals) to confirm.' };
  const user = await prisma.user.findUniqueOrThrow({ where: { id: me.id } });
  if (!(await bcrypt.compare(String(formData.get("password") ?? ""), user.passwordHash))) return { error: "Your password is not correct." };

  await prisma.$transaction(
    async (tx) => {
      await wipeTestData(tx);
      await audit(tx, me, {
        action: "TEST_DATA_CLEARED",
        module: "Security",
        entityType: "AppSettings",
        entityId: "default",
        message: `${me.name} cleared all test data (work, money, clients, vendors, agencies and history) before going live.`,
      });
    },
    { timeout: 60_000 },
  );
  revalidatePath("/", "layout");
  return { error: null, done: true };
}
