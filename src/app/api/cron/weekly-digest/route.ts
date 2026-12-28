// Saturday-morning "how your jobs are going" email, triggered by Vercel's
// scheduler (vercel.json). Only the scheduler may call it: with CRON_SECRET
// set, Vercel sends it as a Bearer token and nothing else is accepted.
// Sending is claimed once per week in the database, so a repeat call does
// nothing.
import { NextResponse } from "next/server";
import { runWeeklyDigest } from "@/lib/weekly-digest";
import { appBaseUrl } from "@/lib/email";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET;
  const auth = req.headers.get("authorization");
  const fromScheduler = secret ? auth === `Bearer ${secret}` : (req.headers.get("user-agent") ?? "").startsWith("vercel-cron/");
  if (!fromScheduler) return new NextResponse("Not found", { status: 404 });
  const result = await runWeeklyDigest(await appBaseUrl());
  return NextResponse.json(result);
}
