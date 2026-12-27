"use server";

import { z } from "zod";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { requirePermission } from "@/lib/session";
import { audit } from "@/lib/audit";
import { normalizePrefix } from "@/lib/document-numbers";
import {
  SERVICE_CATEGORIES,
  documentsFromLines,
  fieldsFromLines,
  stagesFromLines,
  tasksFromLines,
} from "@/lib/service-templates";

const serviceSchema = z.object({
  name: z.string().trim().min(1, "Name is required"),
  code: z
    .string()
    .trim()
    .min(2, "Code is required")
    .transform((v) => v.toUpperCase().replace(/[^A-Z0-9_]/g, "_")),
  category: z.enum(SERVICE_CATEGORIES),
  jobPrefix: z.string().trim().min(1, "Job prefix is required").transform(normalizePrefix),
  description: z.string().optional(),
  slaDays: z.union([z.literal(""), z.coerce.number().int().min(0, "SLA days can't be negative")]),
  active: z.boolean(),
  reconcileQuantities: z.boolean(),
  stages: z.string(),
  documents: z.string(),
  tasks: z.string(),
  fields: z.string(),
  handlingProfileId: z.string(),
  handoverChecks: z.string(),
});

function checksFromLines(text: string) {
  const seen = new Set<string>();
  return text
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean)
    .slice(0, 20)
    .flatMap((label) => {
      const key = "svc_" + label.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "").slice(0, 40);
      if (seen.has(key)) return [];
      seen.add(key);
      return [{ key, label: label.slice(0, 200) }];
    });
}

export async function saveServiceAction(
  id: string | null,
  _prev: { error: string | null },
  formData: FormData,
): Promise<{ error: string | null }> {
  const admin = await requirePermission("catalog.manage");
  const parsed = serviceSchema.safeParse({
    name: formData.get("name") ?? "",
    code: formData.get("code") ?? "",
    category: formData.get("category"),
    jobPrefix: formData.get("jobPrefix") ?? "",
    description: formData.get("description") || undefined,
    slaDays: formData.get("slaDays") ?? "",
    active: formData.get("active") === "on",
    reconcileQuantities: formData.get("reconcileQuantities") === "on",
    stages: formData.get("stages") ?? "",
    documents: formData.get("documents") ?? "",
    tasks: formData.get("tasks") ?? "",
    fields: formData.get("fields") ?? "",
    handlingProfileId: formData.get("handlingProfileId") ?? "",
    handoverChecks: formData.get("handoverChecks") ?? "",
  });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Invalid input" };
  const d = parsed.data;
  const stages = stagesFromLines(d.stages);
  if (stages.length === 0) return { error: "Add at least one workflow stage." };

  const data = {
    name: d.name,
    code: d.code,
    category: d.category,
    jobPrefix: d.jobPrefix,
    description: d.description ?? null,
    slaDays: d.slaDays === "" ? null : d.slaDays,
    active: d.active,
    reconcileQuantities: d.reconcileQuantities,
    stages,
    documents: documentsFromLines(d.documents),
    tasks: tasksFromLines(d.tasks),
    fields: fieldsFromLines(d.fields),
    handlingProfileId: d.handlingProfileId || null,
    handoverChecks: checksFromLines(d.handoverChecks),
  };
  if (d.handlingProfileId && !(await prisma.accessProfile.findUnique({ where: { id: d.handlingProfileId } }))) return { error: "That role no longer exists." };

  // A service with an order form keeps its code: the form is tied to it.
  const current = id ? await prisma.serviceDefinition.findUnique({ where: { id }, select: { code: true, formKey: true } }) : null;
  if (current?.formKey && current.code !== d.code) return { error: `This service's code (${current.code}) is fixed: its order form depends on it.` };
  const clash = await prisma.serviceDefinition.findUnique({ where: { code: d.code } });
  if (clash && clash.id !== id) return { error: `Code ${d.code} is already used by "${clash.name}".` };

  const saved = await prisma.$transaction(async (tx) => {
    const before = id ? await tx.serviceDefinition.findUniqueOrThrow({ where: { id } }) : null;
    const s = id ? await tx.serviceDefinition.update({ where: { id }, data }) : await tx.serviceDefinition.create({ data });
    await audit(tx, admin, {
      action: id ? "SERVICE_UPDATED" : "SERVICE_CREATED",
      module: "Service Catalog",
      entityType: "ServiceDefinition",
      entityId: s.id,
      reference: s.code,
      message: `${id ? "Updated" : "Added"} service "${s.name}"${before && before.active !== s.active ? (s.active ? " (reactivated)" : " (deactivated)") : ""}.`,
    });
    return s;
  });

  revalidatePath("/services");
  redirect(`/services/${saved.id}`);
}
