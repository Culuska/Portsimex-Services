"use server";

import { requirePermission } from "@/lib/session";
import { sendDigestTo } from "@/lib/weekly-digest";
import { appBaseUrl } from "@/lib/email";

/** Settings: send yourself this week's job summary email now, to see it. */
export async function sendTestDigestAction(_prev: { error: string | null; ok?: string }): Promise<{ error: string | null; ok?: string }> {
  const me = await requirePermission("settings.manage");
  const r = await sendDigestTo(me.id, await appBaseUrl(), { evenIfEmpty: true });
  if (r === "no-email") return { error: "Email isn't set up yet -- add RESEND_API_KEY and EMAIL_FROM in Vercel first." };
  if (r === "failed") return { error: "The email couldn't be sent -- check the email service settings." };
  return { error: null, ok: `Sent to ${me.email}.` };
}
