// Operations -> Finance handover rules. Pure module (no app imports) so the
// job page, the actions and the tests share one definition.
//
//   NOT_SUBMITTED --submit--> PENDING_REVIEW --start--> UNDER_REVIEW
//        ^                       |                        |
//        |                       +--------accept----------+--> ACCEPTED --close--> FINANCIALLY_CLOSED
//     RETURNED <-------return----+------------------------+       |
//        ^                                                        | request a charge change
//        +------------- amendment approved <-- AMENDMENT_REQUESTED +
//                       (declined: back to ACCEPTED)

export const FINANCE_STATUSES = [
  "NOT_SUBMITTED",
  "PENDING_REVIEW",
  "UNDER_REVIEW",
  "RETURNED",
  "ACCEPTED",
  "AMENDMENT_REQUESTED",
  "FINANCIALLY_CLOSED",
] as const;
export type FinanceStatus = (typeof FINANCE_STATUSES)[number];

export const FINANCE_STATUS_LABEL: Record<FinanceStatus, string> = {
  NOT_SUBMITTED: "Not sent to Finance",
  PENDING_REVIEW: "Waiting for Finance",
  UNDER_REVIEW: "Finance is checking",
  RETURNED: "Returned to Operations",
  ACCEPTED: "Accepted by Finance",
  AMENDMENT_REQUESTED: "Charge change requested",
  FINANCIALLY_CLOSED: "Financially closed",
};

/** While Finance holds the file, Operations can't add or change its costs. */
export function chargesLocked(status: FinanceStatus): boolean {
  return status === "PENDING_REVIEW" || status === "UNDER_REVIEW" || status === "ACCEPTED" || status === "AMENDMENT_REQUESTED" || status === "FINANCIALLY_CLOSED";
}

export function chargesLockedMessage(status: FinanceStatus): string {
  return status === "FINANCIALLY_CLOSED"
    ? "This job is financially closed -- its costs can't change."
    : status === "ACCEPTED"
      ? "Finance has accepted this job's charges. Ask for a charge change on the job page first."
      : "Finance is reviewing this job's charges. Wait for their answer, or ask Finance to return it.";
}

export function canSubmit(status: FinanceStatus): boolean {
  return status === "NOT_SUBMITTED" || status === "RETURNED";
}

export function canInvoice(status: FinanceStatus): boolean {
  return status === "ACCEPTED";
}

/** Operations may reopen a completed job only while Finance doesn't hold it. */
export function canReopen(status: FinanceStatus): boolean {
  return status === "NOT_SUBMITTED" || status === "RETURNED";
}

// ---------------------------------------------------------------------------
// Checklist before sending to Finance
// ---------------------------------------------------------------------------

export type ChecklistItem = {
  key: string;
  label: string;
  /** auto: worked out from the job; confirm: the officer ticks it. */
  kind: "auto" | "confirm";
  /** auto items only: whether it is satisfied. */
  ok?: boolean;
  /** auto items only: a failed "warn" item is shown but doesn't block. */
  level?: "block" | "warn";
  detail?: string;
};

export type ChecklistInput = {
  jobStatus: string;
  serviceCategory: string;
  isExemption: boolean;
  freight: boolean;
  missingDocs: number;
  missingOutput: number;
  costsAwaitingApproval: number;
  paidCostsWithoutReceipt: number;
  costCount: number;
};

export function handoverChecklist(j: ChecklistInput): ChecklistItem[] {
  const items: ChecklistItem[] = [
    { key: "completed", kind: "auto", level: "block", label: "Work is finished and the job is marked completed", ok: j.jobStatus === "COMPLETED" },
    {
      key: "documents",
      kind: "auto",
      level: "block",
      label: "Required documents received (or waived with a reason)",
      ok: j.missingDocs === 0,
      detail: j.missingDocs > 0 ? `${j.missingDocs} still missing` : undefined,
    },
    {
      key: "output",
      kind: "auto",
      level: "block",
      label: "Final document recorded (certificate, release or proof of delivery)",
      ok: j.missingOutput === 0,
      detail: j.missingOutput > 0 ? `${j.missingOutput} not recorded` : undefined,
    },
    {
      key: "approvals",
      kind: "auto",
      level: "block",
      label: "No costs waiting for approval",
      ok: j.costsAwaitingApproval === 0,
      detail: j.costsAwaitingApproval > 0 ? `${j.costsAwaitingApproval} waiting` : undefined,
    },
    {
      key: "receipts",
      kind: "auto",
      level: "warn",
      label: "Every paid cost has a receipt attached",
      ok: j.paidCostsWithoutReceipt === 0,
      detail: j.paidCostsWithoutReceipt > 0 ? `${j.paidCostsWithoutReceipt} without a receipt -- Finance will see this` : undefined,
    },
    { key: "charges_complete", kind: "confirm", label: j.costCount > 0 ? "All costs for this job are recorded -- nothing else will be added" : "This job has no costs to re-charge" },
  ];
  if (j.freight) items.push({ key: "release", kind: "confirm", label: "Cargo released by the port / airport and delivered" });
  if (j.isExemption) items.push({ key: "exemption_letter", kind: "confirm", label: "Final exemption letter collected and handed over" });
  if (j.serviceCategory === "TRANSPORT" || j.serviceCategory === "VEHICLE") items.push({ key: "delivery", kind: "confirm", label: "Delivery confirmed / vehicle returned" });
  if (j.serviceCategory === "COMMUNICATION") items.push({ key: "topups", kind: "confirm", label: "Every top-up checked as successful (failed ones excluded)" });
  return items;
}

/** Why the job can't be sent yet, or null. `confirmed` are the ticked keys. */
export function handoverBlocker(items: ChecklistItem[], confirmed: string[]): string | null {
  const failed = items.filter((i) => i.kind === "auto" && i.level === "block" && !i.ok);
  if (failed.length > 0) return `Not ready for Finance: ${failed.map((i) => i.label.toLowerCase() + (i.detail ? ` (${i.detail})` : "")).join("; ")}.`;
  const unticked = items.filter((i) => i.kind === "confirm" && !confirmed.includes(i.key));
  if (unticked.length > 0) return `Tick to confirm: ${unticked.map((i) => i.label).join("; ")}.`;
  return null;
}

// ---------------------------------------------------------------------------
// Portsimex service charges proposed with the handover
// ---------------------------------------------------------------------------

export type ServiceCharge = { description: string; amount: number };

/** Pairs description[i] with amount[i]; skips empty rows; rejects bad amounts. */
export function parseServiceCharges(descriptions: string[], amounts: string[]): { charges: ServiceCharge[] } | { error: string } {
  const charges: ServiceCharge[] = [];
  const n = Math.max(descriptions.length, amounts.length);
  for (let i = 0; i < n; i++) {
    const description = (descriptions[i] ?? "").trim();
    const raw = (amounts[i] ?? "").trim();
    if (!description && !raw) continue;
    const amount = Number(raw);
    if (!description) return { error: `Charge ${i + 1}: describe the service.` };
    if (!raw || !Number.isFinite(amount) || amount <= 0) return { error: `"${description}": enter an amount greater than zero.` };
    charges.push({ description: description.slice(0, 200), amount: Math.round(amount * 100) / 100 });
  }
  return { charges };
}

export function readServiceCharges(raw: unknown): ServiceCharge[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((c) => {
    if (typeof c !== "object" || c === null) return [];
    const d = (c as { description?: unknown }).description;
    const a = Number((c as { amount?: unknown }).amount);
    return typeof d === "string" && Number.isFinite(a) && a > 0 ? [{ description: d, amount: a }] : [];
  });
}

export function readConfirmations(raw: unknown): string[] {
  return Array.isArray(raw) ? raw.filter((x): x is string => typeof x === "string") : [];
}

// ---------------------------------------------------------------------------
// The five plain steps shown on every job
// ---------------------------------------------------------------------------

export const FINANCE_STAGES = [
  { key: "operations", who: "Operations", what: "Finish the work and send it to Finance" },
  { key: "review", who: "Finance", what: "Check charges and receipts" },
  { key: "invoice", who: "Finance", what: "Make and send the invoice" },
  { key: "payment", who: "Customer", what: "Pays the invoice" },
  { key: "closed", who: "Finance", what: "Close the file" },
] as const;

/** Index into FINANCE_STAGES of the step the job is on. */
export function financeStageOf(j: { financeStatus: FinanceStatus; invoiced: number; outstanding: number; unbilled: number; draftLines: number }): number {
  switch (j.financeStatus) {
    case "NOT_SUBMITTED":
    case "RETURNED":
      return 0;
    case "PENDING_REVIEW":
    case "UNDER_REVIEW":
    case "AMENDMENT_REQUESTED":
      return 1;
    case "FINANCIALLY_CLOSED":
      return 5;
    case "ACCEPTED":
      if (j.invoiced <= 0.005 || j.unbilled > 0.005 || j.draftLines > 0) return 2;
      if (j.outstanding > 0.005) return 3;
      return 4;
  }
}
