// Duty / tax exemption routing through the ministries.
//
// The file always goes to the Ministry of Foreign Affairs first. Foreign
// Affairs forwards it to each related line ministry (Security, Health,
// Justice); each of those reviews it and sends it BACK to Foreign Affairs.
// Foreign Affairs then writes to the Ministry of Finance, which gives the
// final decision -- Finance does not send it back to Foreign Affairs.
// When Finance is the only related ministry, Foreign Affairs writes to
// Finance directly.
//
// An exemption requested for a cargo operation shares that operation's
// serial number: JOB-LOG-2026-0004 -> JOB-LOG-2026-0004-EX.
//
// Pure module (no app imports) so it is unit tested directly.

import type { DocumentTemplate } from "./service-templates";

// Line ministries are configured by the admin (Government offices marked
// "line ministry"); these are the defaults. Older jobs stored a code
// (SECURITY ...) -- read as the same ministry name, so their stages match.
const LEGACY_CODES: Record<string, string> = {
  SECURITY: "Ministry of Security",
  HEALTH: "Ministry of Health",
  JUSTICE: "Ministry of Justice",
};
export const DEFAULT_LINE_MINISTRIES = Object.values(LEGACY_CODES);

/** A line ministry on a job's route: its full name. */
export type LineMinistry = string;

export const MINISTRY_NAMES = {
  FOREIGN_AFFAIRS: "Ministry of Foreign Affairs",
  FINANCE: "Ministry of Finance",
} as const;

/** Foreign Affairs and Finance are fixed (first and final); they can't be line ministries. */
export function isFixedMinistry(name: string): boolean {
  const n = name.trim().toLowerCase();
  return n.includes("foreign affairs") || n.startsWith("ministry of finance");
}

/** Services handled as a duty / tax exemption case. */
export function isExemptionService(serviceCode: string): boolean {
  return serviceCode === "TAX_EXEMPTION";
}

/** Operations an exemption can be requested for (cargo, transport). */
export function canHaveLinkedExemption(category: string): boolean {
  return category === "LOGISTICS" || category === "TRANSPORT";
}

function nameOf(v: unknown): string | null {
  if (typeof v !== "string" || !v.trim()) return null;
  return LEGACY_CODES[v] ?? v.trim();
}

/** The chosen line ministries, in the order they are offered; unknown or fixed ones are dropped. */
export function parseRoute(values: unknown[], offered: string[]): LineMinistry[] {
  const picked = new Set(values.map(nameOf).filter((x): x is string => !!x));
  return offered.filter((m) => picked.has(m) && !isFixedMinistry(m));
}

/** The ministries chosen for a job (details.exemptionRoute), or null if not chosen yet. */
export function jobExemptionRoute(details: Record<string, unknown>): LineMinistry[] | null {
  const r = details.exemptionRoute;
  if (!Array.isArray(r)) return null;
  return [...new Set(r.map(nameOf).filter((x): x is string => !!x && !isFixedMinistry(x)))];
}

export function routeLabel(route: LineMinistry[]): string {
  const via = route.map((m) => m.replace(/^Ministry of /, ""));
  return via.length ? `Foreign Affairs → ${via.join(", ")} → Foreign Affairs → Finance` : "Foreign Affairs → Finance";
}

export type ExemptionStage = { name: string; requiresDocuments?: boolean; hint: string };

const MOFA = MINISTRY_NAMES.FOREIGN_AFFAIRS;
const MOF = MINISTRY_NAMES.FINANCE;

export function exemptionProcedure(route: LineMinistry[]): { stages: ExemptionStage[]; documents: DocumentTemplate[] } {
  const stages: ExemptionStage[] = [
    { name: "Documents collected from client", hint: "Collect the client's request letter, supplier invoice, import / purchase documents and organization documents." },
    { name: "Document verification", requiresDocuments: true, hint: "Check every document is complete and correct, then prepare the exemption application." },
    { name: `Submitted to ${MOFA}`, hint: `Submit the application and documents to the ${MOFA}; record the reference number.` },
  ];
  for (const m of route) {
    const name = m;
    stages.push(
      { name: `Forwarded by Foreign Affairs to ${name}`, hint: `Foreign Affairs sends the file to the ${name}. Follow up until it is received there.` },
      { name: `${name} review`, hint: `The ${name} reviews the file. If they ask for anything missing, record it with "Missing documents".` },
      { name: `Returned by ${name} to Foreign Affairs`, hint: `The ${name} sends its clearance back to Foreign Affairs; collect a copy of the letter.` },
    );
  }
  stages.push(
    { name: `Foreign Affairs letter to ${MOF}`, hint: `Foreign Affairs writes to the ${MOF} requesting the exemption; get a copy of the letter.` },
    { name: `${MOF} review`, hint: `The ${MOF} reviews the request. Finance gives the final decision and does not send it back to Foreign Affairs.` },
    { name: `Exemption approved by ${MOF}`, hint: "Record the approval (or rejection) and the exemption reference." },
    { name: "Exemption certificate collected", hint: "Collect the signed exemption certificate / approval letter from Finance." },
    { name: "Delivered to client", hint: "Deliver the certificate to the client, or to customs at the airport / seaport for the related cargo. Record who received it and upload the signed receipt." },
  );

  const documents: DocumentTemplate[] = [
    { name: "Client request letter", required: true },
    { name: "Supplier invoice", required: true },
    { name: "Purchase / import documents", required: true },
    { name: "Organization documentation", required: true },
    { name: "Exemption application", required: true },
    { name: "Supporting documents", required: false },
    // Letters along the route: kept on file, collected as the case moves.
    { name: "Foreign Affairs forwarding letter", required: false },
    ...route.map((m) => ({ name: `${m} clearance letter`, required: false })),
    { name: `Foreign Affairs letter to ${MOF}`, required: false },
    { name: `${MOF} approval letter`, required: false },
    { name: "Tax exemption certificate", required: true, isOutput: true },
    { name: "Delivery receipt (signed)", required: false },
  ];
  return { stages, documents };
}

export function exemptionStageHint(details: Record<string, unknown>, stageName: string): string | null {
  const route = jobExemptionRoute(details);
  if (!route) return null;
  return exemptionProcedure(route).stages.find((s) => s.name === stageName)?.hint ?? null;
}

/** JOB-LOG-2026-0004 -> JOB-LOG-2026-0004-EX (then -EX2, -EX3 ... if taken). */
export function linkedExemptionNumber(parentJobNumber: string, taken: Set<string>): string {
  const base = `${parentJobNumber}-EX`;
  if (!taken.has(base)) return base;
  for (let i = 2; ; i++) if (!taken.has(`${base}${i}`)) return `${base}${i}`;
}

/** Ministries a missing-document request can come from, for suggestions. */
export function requesterSuggestions(route: LineMinistry[] | null): string[] {
  return [MOFA, ...(route ?? DEFAULT_LINE_MINISTRIES), MOF, "Customs", "Client"];
}

/** Appends a dated line to a stage's note log. */
export function appendNote(existing: string | null, line: string, at: Date, by: string | null | undefined): string {
  const entry = `${at.toISOString().slice(0, 10)} · ${by ?? "Someone"}: ${line.trim()}`;
  return existing ? `${existing}\n${entry}` : entry;
}

type EvidenceDoc = { name: string; received: boolean; waived: boolean };

/**
 * Approval evidence rule: a ministry's "returned" step needs its clearance
 * letter (received, or waived by a manager), and the final Finance approval
 * needs the Finance approval letter or the exemption certificate actually
 * received -- never waived. Returns the blocking message, or null.
 */
export function exemptionEvidenceBlocker(stageName: string, docs: EvidenceDoc[], details: Record<string, unknown> = {}): string | null {
  const has = (name: string, allowWaiver: boolean) => docs.some((d) => d.name === name && (d.received || (allowWaiver && d.waived)));
  const returned = /^Returned by (.+) to Foreign Affairs$/.exec(stageName);
  if (returned && !has(`${returned[1]} clearance letter`, true)) {
    return `Approval evidence missing: mark the "${returned[1]} clearance letter" as received (upload it) before completing this step.`;
  }
  if (stageName === `Exemption approved by ${MOF}`) {
    if (!has(`${MOF} approval letter`, false) && !has("Tax exemption certificate", false)) {
      return `Approval evidence missing: the exemption can't be marked approved until the "${MOF} approval letter" or the "Tax exemption certificate" is received.`;
    }
    if (!str(details.authorisationNumber)) return "Record the final authorisation number in the Exemption record before marking it approved.";
  }
  if (stageName === "Delivered to client") {
    if (!str(details.deliveredTo) || !str(details.deliveredAt) || !str(details.receivedBy)) return "Record where the certificate was delivered, when and who received it (Exemption record) first.";
    // Jobs opened before the receipt was on the checklist don't have it.
    if (docs.some((d) => d.name === "Delivery receipt (signed)") && !has("Delivery receipt (signed)", false)) return "Upload the signed delivery receipt before completing this step.";
  }
  return null;
}

const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);

// ---------------------------------------------------------------------------
// Exemption record: final authorisation, duty amounts, delivery
// ---------------------------------------------------------------------------

export const DELIVERED_TO = ["Airport customs", "Seaport customs", "The customer"] as const;

export type ExemptionRecord = {
  authorisationNumber: string | null;
  authorisationDate: string | null;
  dutyCurrency: string;
  dutyAssessed: number | null;
  dutyExempted: number | null;
  deliveredTo: string | null;
  deliveredAt: string | null;
  receivedBy: string | null;
};

/** Duty the customer still has to pay after the exemption (government money, never Portsimex income). */
export function dutyPayable(r: Pick<ExemptionRecord, "dutyAssessed" | "dutyExempted">): number | null {
  if (r.dutyAssessed === null) return null;
  return Math.round((r.dutyAssessed - (r.dutyExempted ?? 0)) * 100) / 100;
}

export function checkExemptionRecord(r: ExemptionRecord): string | null {
  const date = /^\d{4}-\d{2}-\d{2}$/;
  if (r.authorisationDate && !date.test(r.authorisationDate)) return "The authorisation date isn't a date.";
  if (r.authorisationDate && !r.authorisationNumber) return "Enter the authorisation number with its date.";
  if (!/^[A-Z]{3}$/.test(r.dutyCurrency)) return "Currency is a 3-letter code, e.g. USD.";
  for (const [label, v] of [["Duty assessed", r.dutyAssessed], ["Duty exempted", r.dutyExempted]] as const) {
    if (v !== null && (!Number.isFinite(v) || v < 0)) return `${label} must be an amount.`;
  }
  if (r.dutyExempted !== null && r.dutyAssessed === null) return "Enter the duty assessed before the amount exempted.";
  if (r.dutyExempted !== null && r.dutyAssessed !== null && r.dutyExempted > r.dutyAssessed) return "The exempted duty can't be more than the duty assessed.";
  if (r.deliveredTo && !(DELIVERED_TO as readonly string[]).includes(r.deliveredTo)) return "Choose where the certificate was delivered.";
  if (r.deliveredAt && !date.test(r.deliveredAt)) return "The delivery date isn't a date.";
  if ((r.deliveredAt || r.receivedBy) && !r.deliveredTo) return "Choose where the certificate was delivered.";
  if (r.deliveredTo && (!r.deliveredAt || !r.receivedBy)) return "Enter the delivery date and who received it.";
  return null;
}
