import type { ServiceForm } from "../types";

const WORK = ["Work permit", "Residence permit"];

// Immigration support: one row per applicant. Offices come from the
// existing Government offices list; submissions and follow-ups use the
// existing Government cases section on the job.
export const IMMIGRATION_FORM: ServiceForm = {
  key: "IMMIGRATION",
  code: "IMMIGRATION",
  name: "Immigration Support",
  category: "IMMIGRATION",
  jobPrefix: "IMM",
  slaDays: 14,
  description: "Work and residence permits, visa extensions and other immigration applications.",
  handlingProfile: "immigration-officer",
  sections: [
    {
      title: "Application",
      fields: [
        { key: "serviceType", label: "Service", type: "select", options: ["Work permit", "Residence permit", "Visa extension", "Entry visa", "Exit permit", "Other"], required: true },
        { key: "serviceOther", label: "Which service?", type: "text", required: true, showIf: { field: "serviceType", equals: "Other" } },
        { key: "applicantCount", label: "Number of applicants", type: "number", min: 1, max: 100, required: true },
        { key: "duration", label: "Duration requested", type: "select", optionList: "DURATIONS", required: true },
        { key: "office", label: "Government office", type: "select", optionList: "GOVERNMENT_OFFICES", hint: "From Settings → Government offices" },
      ],
    },
    {
      title: "Employer",
      fields: [
        { key: "organisation", label: "Employer / organisation", type: "text", required: true },
        { key: "employerLetter", label: "Employer letter provided?", type: "yesno", required: true, showIf: { field: "serviceType", in: WORK } },
        { key: "employerLetterRef", label: "Employer letter reference / date", type: "text", showIf: { field: "employerLetter", equals: "yes" } },
        { key: "employerContact", label: "Employer contact (name, phone)", type: "text" },
      ],
    },
  ],
  lines: {
    kind: "APPLICANT",
    title: "Applicants",
    itemLabel: "Applicant",
    countFrom: "applicantCount",
    referenceKey: "passportNo",
    statusKey: "outcome",
    fileLabel: "Passport bio page and photo",
    fields: [
      { key: "fullName", label: "Full name (as in passport)", type: "text", required: true },
      { key: "nationality", label: "Nationality", type: "text", required: true },
      { key: "passportNo", label: "Passport no.", type: "text", required: true },
      { key: "passportExpiry", label: "Passport expiry", type: "date", required: true },
      { key: "position", label: "Job title / position", type: "text" },
      { key: "outcome", label: "Outcome", type: "select", options: ["Pending", "Approved", "Refused"] },
      { key: "permitNo", label: "Permit / visa no.", type: "text", showIf: { field: "outcome", equals: "Approved" } },
      { key: "validUntil", label: "Valid until", type: "date", showIf: { field: "outcome", equals: "Approved" } },
    ],
  },
  stages: [
    { name: "Documents collected", requiresDocuments: true },
    { name: "Application submitted" },
    { name: "Follow-up with the office" },
    { name: "Decision received" },
    { name: "Documents handed to the customer" },
  ],
  documents: [
    { name: "Employer letter", required: false },
    { name: "Application form (signed)", required: true },
    { name: "Permit / visa issued", required: true, isOutput: true },
  ],
  tasks: [
    { title: "Check passports and photos for every applicant", dueOffsetDays: 1 },
    { title: "Submit the application", dueOffsetDays: 3 },
  ],
  handoverChecks: [{ key: "permits_handed", label: "Permits / passports handed to the customer" }],
  validate: (_d, lines) => {
    const errors: string[] = [];
    const today = new Date().toISOString().slice(0, 10);
    const seen = new Set<string>();
    lines.forEach((l, i) => {
      if (typeof l.data.passportExpiry === "string" && l.data.passportExpiry < today) errors.push(`Applicant ${i + 1}: the passport has expired.`);
      if (l.reference && seen.has(l.reference)) errors.push(`Applicant ${i + 1}: passport no. ${l.reference} is entered twice.`);
      if (l.reference) seen.add(l.reference);
    });
    return errors;
  },
  handoverBlockers: (d, lines) => {
    const rows = lines.filter((l) => !l.reversalOfId);
    const reasons: string[] = [];
    if (typeof d.applicantCount === "number" && rows.length !== d.applicantCount) reasons.push(`${rows.length} of ${d.applicantCount} applicants recorded`);
    const open = rows.filter((l) => {
      const o = ((l.data ?? {}) as Record<string, unknown>).outcome;
      return o !== "Approved" && o !== "Refused";
    }).length;
    if (open) reasons.push(`${open} applicant(s) without an outcome`);
    return reasons;
  },
};
