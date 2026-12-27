import type { ServiceForm } from "../types";

const today = () => new Date().toISOString().slice(0, 10);

// Multiple Entry Visa: one row per passport. The number of rows always
// equals the number of passports on the order, and the job can't go to
// Finance until every passport has a decision and is back with the customer.
export const MEV_FORM: ServiceForm = {
  key: "MEV",
  code: "MEV",
  name: "Multiple Entry Visa (MEV)",
  category: "IMMIGRATION",
  jobPrefix: "MEV",
  slaDays: 10,
  description: "Multiple entry visas: passports received, application, decision and return of every passport.",
  handlingProfile: "immigration-officer",
  sections: [
    {
      title: "Order",
      fields: [
        { key: "passportCount", label: "Number of passports", type: "number", min: 1, max: 100, required: true },
        { key: "visaValidity", label: "Visa validity", type: "select", optionList: "VISA_VALIDITY", required: true },
        { key: "processing", label: "Processing", type: "select", options: ["Normal", "Urgent"], required: true },
        { key: "sponsor", label: "Sponsoring organisation", type: "text", required: true },
        { key: "invitationLetter", label: "Invitation letter provided?", type: "yesno", required: true },
        { key: "invitationRef", label: "Invitation letter reference / date", type: "text", showIf: { field: "invitationLetter", equals: "yes" } },
      ],
    },
    {
      title: "Passport handover",
      fields: [
        { key: "handover", label: "How passports reach Portsimex", type: "select", options: ["Customer delivers to our office", "Portsimex collects", "Courier"], required: true },
        { key: "collectionAddress", label: "Collection address", type: "textarea", required: true, showIf: { field: "handover", equals: "Portsimex collects" }, wide: true },
        { key: "returnTo", label: "Return passports to (name, phone)", type: "text", required: true },
      ],
    },
  ],
  lines: {
    kind: "PASSPORT",
    title: "Passports",
    itemLabel: "Passport",
    countFrom: "passportCount",
    referenceKey: "passportNo",
    statusKey: "decision",
    fileLabel: "Passport bio page",
    fields: [
      { key: "fullName", label: "Full name (as in passport)", type: "text", required: true },
      { key: "nationality", label: "Nationality", type: "text", required: true },
      { key: "passportNo", label: "Passport no.", type: "text", required: true },
      { key: "passportExpiry", label: "Passport expiry", type: "date", required: true },
      { key: "receivedDate", label: "Received on", type: "date" },
      { key: "submission", label: "Submission", type: "select", options: ["Not submitted", "Submitted"] },
      { key: "decision", label: "Decision", type: "select", options: ["Pending", "Approved", "Refused"] },
      { key: "returned", label: "Returned to the customer?", type: "yesno" },
      { key: "returnedDate", label: "Returned on", type: "date", showIf: { field: "returned", equals: "yes" } },
    ],
  },
  stages: [
    { name: "Passports received", requiresDocuments: true },
    { name: "Application submitted" },
    { name: "Decision received" },
    { name: "Passports returned" },
  ],
  documents: [
    { name: "Invitation / sponsor letter", required: false },
    { name: "Visa approvals (copies)", required: true, isOutput: true },
  ],
  tasks: [
    { title: "Check every passport is valid at least 6 months", dueOffsetDays: 1 },
    { title: "Submit the applications", dueOffsetDays: 2 },
  ],
  handoverChecks: [{ key: "passports_signed", label: "Customer signed for every returned passport" }],
  validate: (_d, lines) => {
    const errors: string[] = [];
    const seen = new Set<string>();
    lines.forEach((l, i) => {
      const exp = l.data.passportExpiry;
      if (typeof exp === "string" && exp < today()) errors.push(`Passport ${i + 1}: the passport has expired.`);
      if (l.reference) {
        if (seen.has(l.reference)) errors.push(`Passport ${i + 1}: passport no. ${l.reference} is entered twice.`);
        seen.add(l.reference);
      }
      if (l.data.returned === "yes" && l.data.decision !== "Approved" && l.data.decision !== "Refused") errors.push(`Passport ${i + 1}: record the decision before marking it returned.`);
    });
    return errors;
  },
  handoverBlockers: (d, lines) => {
    const rows = lines.filter((l) => !l.reversalOfId);
    const reasons: string[] = [];
    if (typeof d.passportCount === "number" && rows.length !== d.passportCount) reasons.push(`${rows.length} of ${d.passportCount} passports recorded`);
    const data = (l: { data: unknown }) => (l.data ?? {}) as Record<string, unknown>;
    const undecided = rows.filter((l) => data(l).decision !== "Approved" && data(l).decision !== "Refused").length;
    const notBack = rows.filter((l) => data(l).returned !== "yes").length;
    if (undecided) reasons.push(`${undecided} passport(s) without a decision`);
    if (notBack) reasons.push(`${notBack} passport(s) not returned`);
    return reasons;
  },
};
