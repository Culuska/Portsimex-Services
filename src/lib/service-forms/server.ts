// Database side of the service forms: dropdown lists, adding the form
// services to the catalog (switched OFF), saving a job's order details and
// rows, and keeping a request's order details until the job opens.
import type { Prisma, PrismaClient } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { detailsOf } from "@/lib/jobs";
import { applyFreightRoute } from "@/lib/workflow";
import { freightKindOf, isFreightMode } from "@/lib/freight-procedures";
import { OPTION_LISTS, SERVICE_FORMS, serviceForm } from "./index";
import type { Details, ParsedLine, ServiceForm } from "./types";
import { protectedLine } from "./rules";

type Db = Prisma.TransactionClient | PrismaClient;

// ---------------------------------------------------------------------------
// Dropdown lists
// ---------------------------------------------------------------------------

export async function ensureOptionLists(db: Db = prisma) {
  const have = new Set((await db.optionListItem.groupBy({ by: ["listKey"] })).map((g) => g.listKey));
  const missing = Object.entries(OPTION_LISTS).filter(([k]) => !have.has(k));
  if (missing.length === 0) return;
  await db.optionListItem.createMany({
    data: missing.flatMap(([listKey, l]) => l.defaults.map((v, i) => ({ listKey, value: v, label: v, sortOrder: i }))),
    skipDuplicates: true,
  });
}

/** Active values of every list, in order. */
export async function optionLists(db: Db = prisma): Promise<Record<string, string[]>> {
  await ensureOptionLists(db);
  const items = await db.optionListItem.findMany({ where: { active: true }, orderBy: [{ listKey: "asc" }, { sortOrder: "asc" }, { label: "asc" }] });
  const out: Record<string, string[]> = {};
  for (const i of items) (out[i.listKey] ??= []).push(i.value);
  // Government offices come from the existing list (Settings -> Government offices).
  out.GOVERNMENT_OFFICES = (await db.governmentAgency.findMany({ where: { active: true }, orderBy: { name: "asc" }, select: { name: true } })).map((a) => a.name);
  return out;
}

// ---------------------------------------------------------------------------
// The form services in the catalog: added once, switched OFF.
// ---------------------------------------------------------------------------

export async function ensureServiceForms(db: Db = prisma) {
  const forms = Object.values(SERVICE_FORMS).filter((f): f is ServiceForm => !!f);
  const existing = new Set((await db.serviceDefinition.findMany({ where: { code: { in: forms.map((f) => f.code) } }, select: { code: true } })).map((s) => s.code));
  const toAdd = forms.filter((f) => !existing.has(f.code));
  if (toAdd.length === 0) return;
  const profiles = await db.accessProfile.findMany({ where: { key: { in: toAdd.map((f) => f.handlingProfile).filter((k): k is string => !!k) } }, select: { id: true, key: true } });
  for (const f of toAdd) {
    await db.serviceDefinition.create({
      data: {
        code: f.code,
        name: f.name,
        category: f.category,
        jobPrefix: f.jobPrefix,
        description: f.description,
        slaDays: f.slaDays,
        active: false,
        sortOrder: -100,
        stages: f.stages,
        documents: f.documents,
        tasks: f.tasks,
        fields: [],
        formKey: f.key,
        handoverChecks: f.handoverChecks,
        handlingProfileId: profiles.find((p) => p.key === f.handlingProfile)?.id ?? null,
      },
    });
  }
}

// ---------------------------------------------------------------------------
// A job's order details and rows
// ---------------------------------------------------------------------------

export type OrderPayload = { details: Details; lines: ParsedLine[] };


function stable(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(stable).join(",")}]`;
  if (v && typeof v === "object") return `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${stable((v as Record<string, unknown>)[k])}`).join(",")}}`;
  return JSON.stringify(v ?? null);
}

/** Saves details (merged) and rows (by id) on a job. Returns an error, or null. */
export async function saveOrder(tx: Prisma.TransactionClient, jobId: string, form: ServiceForm, payload: OrderPayload, userId: string, files: Record<number, { url: string; fileName: string }> = {}): Promise<string | null> {
  const job = await tx.job.findUniqueOrThrow({ where: { id: jobId }, select: { details: true, lines: { include: { reversedBy: { select: { id: true } } } } } });
  const kind = form.lines?.kind;
  const keepIds = new Set(payload.lines.map((l) => l.id).filter(Boolean));
  if (kind) {
    // Reversals are their own records, made by the reversal action only.
    const reversalIds = job.lines.filter((x) => x.reversalOfId).map((x) => x.id);
    if (payload.lines.some((l) => l.id && reversalIds.includes(l.id))) return "A reversal can't be changed.";
    for (const l of job.lines.filter((x) => x.kind === kind && !x.reversalOfId && !keepIds.has(x.id))) {
      if (protectedLine(l)) return `Row "${l.reference ?? l.id}" is a recorded transaction and can't be removed${l.kind === "TOPUP" ? " -- record a reversal instead" : ""}.`;
    }
    for (const l of payload.lines) {
      if (l.id) {
        const before = job.lines.find((x) => x.id === l.id && x.kind === kind);
        if (!before) return "A row no longer belongs to this job -- reload the page.";
        if (protectedLine(before) && (before.status !== l.status || Number(before.amount ?? 0) !== Number(l.amount ?? 0) || before.reference !== l.reference || stable(before.data) !== stable(l.data))) {
          return `Row "${before.reference ?? before.id}" is a recorded transaction: its status, amount and reference can't change${before.kind === "TOPUP" ? " -- record a reversal instead" : ""}.`;
        }
      }
    }
    await tx.jobLine.deleteMany({ where: { jobId, kind, reversalOfId: null, reversedBy: null, id: { notIn: [...keepIds] as string[] } } });
    for (const [i, l] of payload.lines.entries()) {
      const file = files[i];
      const data = { position: i, data: l.data as Prisma.InputJsonValue, reference: l.reference, amount: l.amount, status: l.status, ...(file ? { fileUrl: file.url, fileName: file.fileName } : {}) };
      if (l.id) await tx.jobLine.update({ where: { id: l.id }, data });
      else await tx.jobLine.create({ data: { ...data, jobId, kind, createdById: userId } });
    }
  }
  const before = detailsOf(job.details);
  const merged: Record<string, unknown> = { ...before, ...payload.details };
  // A form question left out of the new answers is hidden (or emptied) now:
  // its old answer is removed, so hidden fields never stay saved.
  for (const f of form.sections.flatMap((sec) => sec.fields)) if (!(f.key in payload.details)) delete merged[f.key];
  // A changed dangerous-goods answer needs a fresh manager review.
  if (["dangerousGoods", "unNumber", "dgClass"].some((k) => String(before[k] ?? "") !== String(merged[k] ?? ""))) {
    for (const k of ["dgReviewedAt", "dgReviewedById", "dgReviewedBy", "dgReviewNote"]) delete merged[k];
  }
  await tx.job.update({ where: { id: jobId }, data: { details: merged as Prisma.InputJsonValue } });
  return null;
}

/**
 * Applies an order to a newly opened job: details, rows and -- for Sea /
 * Air freight -- the standard Seaport / Airport procedure.
 */
export async function applyOrderToNewJob(tx: Prisma.TransactionClient, jobId: string, payload: OrderPayload, userId: string) {
  const job = await tx.job.findUniqueOrThrow({ where: { id: jobId }, include: { service: true, stages: true, documents: true, tasks: true } });
  const form = serviceForm(job.service.formKey);
  if (!form) return;
  const err = await saveOrder(tx, jobId, form, { details: payload.details, lines: payload.lines.map((l) => ({ ...l, id: undefined })) }, userId);
  if (err) throw new Error(err);
  const kind = freightKindOf(job.service.code);
  const mode = payload.details.mode;
  if (kind && isFreightMode(mode)) {
    const fresh = await tx.job.findUniqueOrThrow({ where: { id: jobId }, include: { service: true, stages: true, documents: true, tasks: true } });
    await applyFreightRoute(tx, fresh, kind, mode, new Date());
  }
}

// ---------------------------------------------------------------------------
// Order details on a request line, until the job opens.
// ---------------------------------------------------------------------------

export async function saveRequestOrder(db: Db, lineId: string, payload: OrderPayload) {
  await db.serviceRequestLine.update({ where: { id: lineId }, data: { formData: payload as unknown as Prisma.InputJsonValue } });
}

export async function readRequestOrder(db: Db, lineId: string): Promise<OrderPayload | null> {
  const line = await db.serviceRequestLine.findUnique({ where: { id: lineId }, select: { formData: true } });
  const v = line?.formData as Partial<OrderPayload> | undefined;
  if (!v || typeof v !== "object" || !v.details) return null;
  return { details: v.details, lines: Array.isArray(v.lines) ? v.lines : [] };
}
