"use server";

// Portal access for a customer's people: created by the Super Admin (who
// alone creates accounts). The customer sets their own password from a
// one-time link -- emailed when email is set up, otherwise shown once for
// the admin to send. No password is ever chosen or shown by staff.
import { CUSTOMER_PORTAL_ENABLED } from "@/lib/portal-rules";
import crypto from "node:crypto";
import bcrypt from "bcryptjs";
import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/prisma";
import { requireSuperAdmin } from "@/lib/session";
import { audit } from "@/lib/audit";
import { generateLinkToken } from "@/lib/totp";
import { appBaseUrl, emailConfigured, sendEmail } from "@/lib/email";

type LinkState = { error: string | null; link?: string; emailed?: boolean };
const LINK_DAYS = 7;

async function inviteLink(userId: string, createdById: string, email: string, name: string, clientName: string): Promise<{ link: string; emailed: boolean }> {
  const { token, hash } = generateLinkToken();
  await prisma.authToken.create({ data: { purpose: "PASSWORD_RESET", tokenHash: hash, userId, createdById, expiresAt: new Date(Date.now() + LINK_DAYS * 86_400_000) } });
  const link = `${await appBaseUrl()}/reset-password?token=${token}`;
  const emailed = emailConfigured()
    ? await sendEmail(
        email,
        "Your Portsimex Services customer portal",
        `Hello ${name},\n\nPortsimex Services has opened a customer portal account for you (${clientName}). There you can send requests, answer quotations, follow your jobs and see your invoices.\n\nSet your password here (the link works once and expires in ${LINK_DAYS} days):\n${link}\n\nYour sign-in email is ${email}.\n`,
      )
    : false;
  return { link, emailed };
}

export async function givePortalAccessAction(clientId: string, _prev: LinkState, fd: FormData): Promise<LinkState> {
  const me = await requireSuperAdmin();
  if (!CUSTOMER_PORTAL_ENABLED) return { error: "Customer logins are switched off -- customers send their requests by email." };
  const client = await prisma.client.findUniqueOrThrow({ where: { id: clientId }, select: { name: true, status: true } });
  if (client.status === "SUSPENDED") return { error: "This customer is suspended -- reactivate them first." };
  const name = String(fd.get("name") ?? "").trim().slice(0, 100);
  const email = String(fd.get("email") ?? "").trim().toLowerCase().slice(0, 200);
  if (name.length < 2) return { error: "Enter the person's name." };
  if (!/^\S+@\S+\.\S+$/.test(email)) return { error: "Enter a valid email address." };
  if (await prisma.user.findUnique({ where: { email } })) return { error: "That email already has an account." };
  // A random password nobody knows: the customer sets their own from the link.
  const user = await prisma.user.create({
    data: { name, email, role: "CUSTOMER", vendorClientId: clientId, passwordHash: await bcrypt.hash(crypto.randomBytes(32).toString("hex"), 12), mustChangePassword: false },
  });
  const { link, emailed } = await inviteLink(user.id, me.id, email, name, client.name);
  await audit(prisma, me, { action: "PORTAL_ACCESS_GIVEN", module: "Customers", entityType: "User", entityId: user.id, reference: client.name, message: `${me.name} gave ${name} (${email}) access to the customer portal for ${client.name}${emailed ? " -- invitation emailed" : ""}.` });
  revalidatePath(`/clients/${clientId}`);
  return { error: null, link: emailed ? undefined : link, emailed };
}

export async function newPortalLinkAction(userId: string, _prev: LinkState): Promise<LinkState> {
  const me = await requireSuperAdmin();
  if (!CUSTOMER_PORTAL_ENABLED) return { error: "Customer logins are switched off -- customers send their requests by email." };
  const user = await prisma.user.findUniqueOrThrow({ where: { id: userId }, include: { vendorClient: { select: { name: true } } } });
  if (user.role !== "CUSTOMER" || !user.vendorClient) return { error: "Not a customer portal account." };
  if (!user.active) return { error: "Turn the access back on first." };
  const { link, emailed } = await inviteLink(user.id, me.id, user.email, user.name, user.vendorClient.name);
  await audit(prisma, me, { action: "RESET_LINK_CREATED", module: "Security", entityType: "User", entityId: userId, message: `${me.name} created a new portal password link for ${user.name}${emailed ? " (emailed)" : ""}.` });
  return { error: null, link: emailed ? undefined : link, emailed };
}

export async function setPortalAccessAction(userId: string, active: boolean): Promise<{ error: string | null }> {
  const me = await requireSuperAdmin();
  const user = await prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { role: true, name: true, vendorClientId: true } });
  if (user.role !== "CUSTOMER") return { error: "Not a customer portal account." };
  // Turning access off also ends any open session.
  await prisma.user.update({ where: { id: userId }, data: { active, ...(active ? {} : { sessionVersion: { increment: 1 } }) } });
  await audit(prisma, me, { action: active ? "PORTAL_ACCESS_ON" : "PORTAL_ACCESS_OFF", module: "Customers", entityType: "User", entityId: userId, message: `${me.name} turned ${active ? "on" : "off"} portal access for ${user.name}.` });
  revalidatePath(`/clients/${user.vendorClientId}`);
  return { error: null };
}
