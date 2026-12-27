"use server";

// Customer agreements: agreed prices per customer and service. A rate is
// entered by sales / operations and approved by a manager who isn't the
// person who entered it. Approved rates for the same thing can't overlap.
import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/prisma";
import { requirePermission } from "@/lib/session";
import { audit } from "@/lib/audit";
import { uploadJobFile } from "@/lib/blob";
import { makerCheckerError } from "@/lib/maker-checker";
import { notify, usersWithPermission } from "@/lib/handover";
import { checkRate, ratesOverlap } from "@/lib/agreement-rules";

type State = { error: string | null };
const MAX_DOC = 4 * 1024 * 1024;
const DOC_TYPES = ["application/pdf", "image/jpeg", "image/png"];
const utc = (s: string) => new Date(`${s}T00:00:00Z`);

export async function addRateAction(clientId: string, _prev: State, fd: FormData): Promise<State> {
  const user = await requirePermission("clients.manage", "quotes.manage");
  const client = await prisma.client.findUniqueOrThrow({ where: { id: clientId }, select: { name: true } });
  const input = {
    description: String(fd.get("description") ?? "").trim().slice(0, 200),
    unit: String(fd.get("unit") ?? "").trim().slice(0, 40),
    currency: String(fd.get("currency") ?? "USD").trim().toUpperCase().slice(0, 3),
    price: Number(fd.get("price")),
    effectiveFrom: String(fd.get("effectiveFrom") ?? ""),
    effectiveTo: String(fd.get("effectiveTo") ?? ""),
  };
  const bad = checkRate(input);
  if (bad) return { error: bad };
  const serviceId = String(fd.get("serviceId") ?? "") || null;
  if (serviceId && !(await prisma.serviceDefinition.count({ where: { id: serviceId } }))) return { error: "That service is no longer in the catalog." };

  let doc: { url: string; fileName: string } | null = null;
  const f = fd.get("document");
  if (f instanceof File && f.size > 0) {
    if (f.size > MAX_DOC) return { error: "The agreement document is larger than 4 MB." };
    if (!DOC_TYPES.includes(f.type)) return { error: "Upload the agreement as a PDF, JPG or PNG." };
    try {
      doc = await uploadJobFile(f, `clients/${clientId}/agreements`);
    } catch {
      return { error: "The document couldn't be stored. Try again, or save the rate without it." };
    }
  }

  await prisma.$transaction(async (tx) => {
    const rate = await tx.clientRate.create({
      data: {
        clientId,
        serviceId,
        description: input.description,
        unit: input.unit,
        currency: input.currency,
        price: input.price,
        effectiveFrom: utc(input.effectiveFrom),
        effectiveTo: input.effectiveTo ? utc(input.effectiveTo) : null,
        notes: String(fd.get("notes") ?? "").trim().slice(0, 1000) || null,
        documentUrl: doc?.url ?? null,
        documentName: doc?.fileName ?? null,
        createdById: user.id,
      },
    });
    await audit(tx, user, {
      action: "CLIENT_RATE_ADDED",
      module: "Customers",
      entityType: "ClientRate",
      entityId: rate.id,
      reference: client.name,
      message: `Agreed rate for ${client.name}: ${input.description}, ${input.currency} ${input.price.toFixed(2)} ${input.unit}, from ${input.effectiveFrom}${input.effectiveTo ? ` to ${input.effectiveTo}` : ""} -- waiting for approval.`,
    });
    await notify(tx, (await usersWithPermission("requests.approve", tx)).filter((u) => u !== user.id), null, `New agreed rate for ${client.name} to approve: ${input.description} (${input.currency} ${input.price.toFixed(2)} ${input.unit}).`);
  });
  revalidatePath(`/clients/${clientId}`);
  return { error: null };
}

export async function decideRateAction(rateId: string, _prev: State, fd: FormData): Promise<State> {
  const user = await requirePermission("requests.approve");
  const rate = await prisma.clientRate.findUniqueOrThrow({ where: { id: rateId }, include: { client: { select: { name: true } } } });
  if (rate.status !== "PENDING") return { error: "This rate was already decided -- reload the page." };
  const self = makerCheckerError(user.id, rate.createdById, "approve");
  if (self) return { error: self };
  const decision = String(fd.get("decision") ?? "");
  if (decision !== "approve" && decision !== "reject") return { error: "Choose approve or reject." };
  const note = String(fd.get("note") ?? "").trim().slice(0, 500);
  if (decision === "reject" && note.length < 3) return { error: "Give the reason for rejecting." };
  if (decision === "approve") {
    const others = await prisma.clientRate.findMany({ where: { clientId: rate.clientId, status: "APPROVED", id: { not: rate.id } } });
    const clash = others.find((o) => ratesOverlap(o, rate));
    if (clash) return { error: `It overlaps the approved rate "${clash.description}" (${clash.currency} ${Number(clash.price).toFixed(2)} ${clash.unit}) -- retire that one or give it an end date first.` };
  }
  await prisma.$transaction(async (tx) => {
    const n = await tx.clientRate.updateMany({
      where: { id: rateId, status: "PENDING" },
      data: { status: decision === "approve" ? "APPROVED" : "REJECTED", approvedById: user.id, approvedAt: new Date(), decisionNote: note || null },
    });
    if (n.count !== 1) throw new Error("This rate was already decided.");
    await audit(tx, user, {
      action: decision === "approve" ? "CLIENT_RATE_APPROVED" : "CLIENT_RATE_REJECTED",
      module: "Customers",
      entityType: "ClientRate",
      entityId: rateId,
      reference: rate.client.name,
      message: `${decision === "approve" ? "Approved" : "Rejected"} agreed rate for ${rate.client.name}: ${rate.description} (${rate.currency} ${Number(rate.price).toFixed(2)} ${rate.unit})${note ? ` -- ${note}` : ""}.`,
    });
    await notify(tx, [rate.createdById], null, `Agreed rate for ${rate.client.name} (${rate.description}) was ${decision === "approve" ? "approved" : `rejected: ${note}`}.`);
  });
  revalidatePath(`/clients/${rate.clientId}`);
  return { error: null };
}

// Ends an approved rate (kept for history; quotes that used it keep their prices).
export async function retireRateAction(rateId: string): Promise<State> {
  const user = await requirePermission("requests.approve");
  const rate = await prisma.clientRate.findUniqueOrThrow({ where: { id: rateId }, include: { client: { select: { name: true } } } });
  if (rate.status !== "APPROVED") return { error: "Only an approved rate can be retired." };
  await prisma.$transaction(async (tx) => {
    await tx.clientRate.update({ where: { id: rateId }, data: { status: "RETIRED", retiredAt: new Date() } });
    await audit(tx, user, { action: "CLIENT_RATE_RETIRED", module: "Customers", entityType: "ClientRate", entityId: rateId, reference: rate.client.name, message: `Retired agreed rate for ${rate.client.name}: ${rate.description} (${rate.currency} ${Number(rate.price).toFixed(2)} ${rate.unit}).` });
  });
  revalidatePath(`/clients/${rate.clientId}`);
  return { error: null };
}
