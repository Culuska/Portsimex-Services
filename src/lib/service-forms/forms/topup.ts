import type { ServiceForm, StoredLine } from "../types";

export const TOPUP_STATUS = { PENDING: "Pending", SUCCESS: "Successful", FAILED: "Failed", REVERSED: "Reversal" };

/** Only successful top-ups that were never reversed are billed. */
export function billableTopUp(l: Pick<StoredLine, "status" | "reversalOfId" | "reversedBy">) {
  return l.status === "SUCCESS" && !l.reversalOfId && !l.reversedBy;
}

// Top-ups: one row per number. Each is executed and recorded with the
// operator's transaction ID (or marked failed with the reason). A
// successful row is locked; a mistake is corrected with a reversal -- a new
// linked row -- and the original is never changed. Only successful,
// non-reversed rows are billed, added to the Finance handover automatically.
export const TOPUP_FORM: ServiceForm = {
  key: "TOPUP",
  code: "TOPUP_SERVICE",
  name: "Top-up",
  category: "COMMUNICATION",
  jobPrefix: "TOP",
  slaDays: 1,
  description: "Airtime and data bundle top-ups, single or bulk, with transaction IDs, failures and reversals.",
  handlingProfile: "communication-officer",
  sections: [
    {
      title: "Top-up order",
      fields: [
        { key: "operator", label: "Operator", type: "select", optionList: "OPERATORS", required: true },
        { key: "mode", label: "Single or bulk", type: "select", options: ["Single", "Bulk"], required: true },
        { key: "recurring", label: "Repeat every month", type: "yesno", required: true },
        { key: "recurringDay", label: "Day of the month", type: "number", min: 1, max: 28, required: true, showIf: { field: "recurring", equals: "yes" } },
        { key: "recurringUntil", label: "Repeat until", type: "date", showIf: { field: "recurring", equals: "yes" }, hint: "Leave empty until the customer cancels." },
      ],
    },
  ],
  lines: {
    kind: "TOPUP",
    title: "Numbers to top up",
    itemLabel: "Number",
    minRows: 1,
    referenceKey: "transactionId",
    amountKey: "amount",
    statusKey: "status",
    fields: [
      { key: "phone", label: "Phone number", type: "phone", required: true },
      { key: "type", label: "Airtime or data", type: "select", options: ["Airtime", "Data bundle"], required: true },
      { key: "bundle", label: "Data bundle", type: "select", optionList: "DATA_BUNDLES", required: true, showIf: { field: "type", equals: "Data bundle" } },
      { key: "amount", label: "Amount (USD)", type: "number", min: 0.01, max: 100000, required: true },
      { key: "status", label: "Result", type: "select", options: ["PENDING", "SUCCESS", "FAILED"], labels: TOPUP_STATUS, hint: "Leave as pending until it is done." },
      { key: "transactionId", label: "Transaction ID", type: "text", required: true, showIf: { field: "status", equals: "SUCCESS" } },
      { key: "failureReason", label: "Why it failed", type: "text", required: true, showIf: { field: "status", equals: "FAILED" } },
    ],
  },
  stages: [{ name: "Received" }, { name: "Executed" }, { name: "Confirmed to customer", requiresDocuments: true }],
  documents: [{ name: "Operator confirmation / statement", required: true, isOutput: true }],
  tasks: [{ title: "Execute the top-ups and record the transaction IDs", dueOffsetDays: 0 }],
  handoverChecks: [{ key: "evidence_attached", label: "Operator evidence attached for the successful top-ups" }],
  validate: (d, lines) => {
    const errors: string[] = [];
    if (d.mode === "Single" && lines.length > 1) errors.push(`Single top-up: enter one number (${lines.length} entered), or choose Bulk.`);
    const ids = lines.map((l) => l.reference).filter(Boolean);
    if (new Set(ids).size !== ids.length) errors.push("The same transaction ID is entered twice.");
    return errors;
  },
  handoverBlockers: (_d, lines) => {
    const rows = lines.filter((l) => !l.reversalOfId);
    const pending = rows.filter((l) => l.status !== "SUCCESS" && l.status !== "FAILED").length;
    return pending ? [`${pending} top-up(s) still pending -- record the result`] : [];
  },
  billableLines: (d, lines) =>
    lines.filter(billableTopUp).map((l) => {
      const v = (l.data ?? {}) as Record<string, unknown>;
      const what = v.type === "Data bundle" ? `data ${String(v.bundle ?? "")}` : "airtime";
      return { description: `Top-up ${String(v.phone ?? "")} -- ${what} (${String(d.operator ?? "")}, TX ${l.reference ?? ""})`, amount: Number(l.amount ?? 0) };
    }),
};
