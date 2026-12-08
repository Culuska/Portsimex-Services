"use server";

// Customer check: a new customer is PENDING until a manager verifies their
// registration; a SUSPENDED customer gets no new work. Plus the customer's
// contact people.

import { z } from "zod";
import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/prisma";
import { requirePermission } from "@/lib/session";
import { audit } from "@/lib/audit";

type State = { error: string | null };
const ok: State = { error: null };

function refresh(clientId: string) {
  revalidatePath(`/clients/${clientId}`);
  revalidatePath("/clients");
}

export async function verifyClientAction(clientId: string, _prev: State, formData: FormData): Promise<State> {
  const user = await requirePermission("requests.approve");
  const registrationNumber = String(formData.get("registrationNumber") ?? "").trim().slice(0, 80);
  if (!registrationNumber) return { error: "Enter the registration / licence number you checked." };
  const client = await prisma.client.findUniqueOrThrow({ where: { id: clientId } });
  await prisma.$transaction(async (tx) => {
    await tx.client.update({ where: { id: clientId }, data: { status: "ACTIVE", registrationNumber, verifiedAt: new Date(), verifiedById: user.id, statusReason: null } });
    await audit(tx, user, {
      action: "CLIENT_VERIFIED",
      module: "Customers",
      entityType: "Client",
      entityId: clientId,
      reference: client.mnemonic,
      before: { status: client.status, registrationNumber: client.registrationNumber },
      after: { status: "ACTIVE", registrationNumber },
      message: `${user.name} verified ${client.name} (registration ${registrationNumber}).`,
    });
  });
  refresh(clientId);
  return ok;
}

export async function suspendClientAction(clientId: string, _prev: State, formData: FormData): Promise<State> {
  const user = await requirePermission("requests.approve");
  const reason = String(formData.get("reason") ?? "").trim().slice(0, 500);
  if (reason.length < 3) return { error: "Give the reason for suspending." };
  const client = await prisma.client.findUniqueOrThrow({ where: { id: clientId } });
  await prisma.$transaction(async (tx) => {
    await tx.client.update({ where: { id: clientId }, data: { status: "SUSPENDED", statusReason: reason } });
    await audit(tx, user, {
      action: "CLIENT_SUSPENDED",
      module: "Customers",
      entityType: "Client",
      entityId: clientId,
      reference: client.mnemonic,
      before: { status: client.status },
      after: { status: "SUSPENDED", reason },
      message: `${user.name} suspended ${client.name}: ${reason}`,
    });
  });
  refresh(clientId);
  return ok;
}

export async function reactivateClientAction(clientId: string): Promise<State> {
  const user = await requirePermission("requests.approve");
  const client = await prisma.client.findUniqueOrThrow({ where: { id: clientId } });
  if (client.status !== "SUSPENDED") return { error: "The customer isn't suspended." };
  await prisma.$transaction(async (tx) => {
    await tx.client.update({ where: { id: clientId }, data: { status: client.verifiedAt ? "ACTIVE" : "PENDING", statusReason: null } });
    await audit(tx, user, {
      action: "CLIENT_REACTIVATED",
      module: "Customers",
      entityType: "Client",
      entityId: clientId,
      reference: client.mnemonic,
      message: `${user.name} reactivated ${client.name}.`,
    });
  });
  refresh(clientId);
  return ok;
}

const contactSchema = z.object({
  name: z.string().trim().min(1, "Contact name is required").max(120),
  position: z.string().trim().max(120),
  phone: z.string().trim().max(60),
  email: z.union([z.literal(""), z.string().trim().email("Enter a valid email")]),
  isPrimary: z.boolean(),
});

export async function addContactAction(clientId: string, _prev: State, formData: FormData): Promise<State> {
  const user = await requirePermission("clients.manage");
  const parsed = contactSchema.safeParse({
    name: formData.get("name") ?? "",
    position: formData.get("position") ?? "",
    phone: formData.get("phone") ?? "",
    email: String(formData.get("email") ?? "").trim(),
    isPrimary: formData.get("isPrimary") === "on",
  });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Invalid input" };
  const d = parsed.data;
  const client = await prisma.client.findUniqueOrThrow({ where: { id: clientId }, select: { name: true, mnemonic: true } });
  await prisma.$transaction(async (tx) => {
    if (d.isPrimary) await tx.clientContact.updateMany({ where: { clientId }, data: { isPrimary: false } });
    await tx.clientContact.create({ data: { clientId, name: d.name, position: d.position || null, phone: d.phone || null, email: d.email || null, isPrimary: d.isPrimary } });
    await audit(tx, user, {
      action: "CLIENT_CONTACT_ADDED",
      module: "Customers",
      entityType: "Client",
      entityId: clientId,
      reference: client.mnemonic,
      message: `Contact ${d.name}${d.position ? ` (${d.position})` : ""} added to ${client.name}.`,
    });
  });
  refresh(clientId);
  return ok;
}

export async function removeContactAction(clientId: string, contactId: string): Promise<State> {
  const user = await requirePermission("clients.manage");
  const contact = await prisma.clientContact.findFirst({ where: { id: contactId, clientId } });
  if (!contact) return { error: "Contact not found." };
  await prisma.$transaction(async (tx) => {
    await tx.clientContact.delete({ where: { id: contactId } });
    await audit(tx, user, {
      action: "CLIENT_CONTACT_REMOVED",
      module: "Customers",
      entityType: "Client",
      entityId: clientId,
      before: { name: contact.name, position: contact.position, phone: contact.phone, email: contact.email },
      message: `Contact ${contact.name} removed.`,
    });
  });
  refresh(clientId);
  return ok;
}
