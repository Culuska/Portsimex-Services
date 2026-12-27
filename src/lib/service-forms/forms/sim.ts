import type { ServiceForm } from "../types";

const STATUS = { PENDING: "Pending", ACTIVE: "Active", FAILED: "Failed" };
const DELIVER = "Deliver to the customer";

// New SIM cards: one row per SIM (the number ordered), with the user's
// registration details and a private ID / passport copy. Phone number and
// ICCID are recorded on activation; Finance waits until every SIM is active.
export const SIM_FORM: ServiceForm = {
  key: "SIM",
  code: "NEW_SIM_CARD",
  name: "New SIM Card",
  category: "COMMUNICATION",
  jobPrefix: "SIM",
  slaDays: 2,
  description: "New physical SIMs or eSIMs: registration per user, activation, phone number and ICCID.",
  handlingProfile: "communication-officer",
  sections: [
    {
      title: "SIM order",
      fields: [
        { key: "operator", label: "Operator", type: "select", optionList: "OPERATORS", required: true },
        { key: "quantity", label: "Number of SIMs", type: "number", min: 1, max: 200, required: true },
        { key: "simType", label: "SIM type", type: "select", options: ["Physical SIM", "eSIM"], required: true },
        { key: "plan", label: "Plan", type: "select", options: ["Voice and data", "Data only"], required: true },
        { key: "initialTopUp", label: "Initial top-up", type: "yesno", required: true },
        { key: "initialTopUpAmount", label: "Initial top-up per SIM (USD)", type: "number", min: 0.01, required: true, showIf: { field: "initialTopUp", equals: "yes" } },
      ],
    },
    {
      title: "Delivery",
      fields: [
        { key: "delivery", label: "Delivery", type: "select", options: ["Collect at the Portsimex office", DELIVER, "eSIM QR code by email"], required: true },
        { key: "deliveryAddress", label: "Delivery address", type: "textarea", required: true, showIf: { field: "delivery", equals: DELIVER } },
        { key: "deliveryContact", label: "Receiver's name", type: "text", required: true, showIf: { field: "delivery", equals: DELIVER } },
        { key: "deliveryPhone", label: "Receiver's phone", type: "phone", required: true, showIf: { field: "delivery", equals: DELIVER } },
        { key: "qrEmail", label: "Email for the eSIM QR codes", type: "text", required: true, showIf: { field: "delivery", equals: "eSIM QR code by email" } },
      ],
    },
  ],
  lines: {
    kind: "SIM",
    title: "SIM users (one per SIM)",
    itemLabel: "SIM",
    countFrom: "quantity",
    referenceKey: "iccid",
    statusKey: "activation",
    fileLabel: "ID / passport copy",
    fields: [
      { key: "userName", label: "User's full name", type: "text", required: true },
      { key: "idType", label: "ID type", type: "select", options: ["National ID", "Passport"], required: true },
      { key: "idNumber", label: "ID / passport number", type: "text", required: true },
      { key: "nationality", label: "Nationality", type: "text" },
      { key: "iccid", label: "ICCID (SIM serial)", type: "text", hint: "Printed on the SIM card / eSIM profile" },
      { key: "activation", label: "Activation", type: "select", options: Object.keys(STATUS), labels: STATUS },
      { key: "phoneNumber", label: "Phone number", type: "phone", required: true, showIf: { field: "activation", equals: "ACTIVE" } },
      { key: "failureReason", label: "Why it failed", type: "text", required: true, showIf: { field: "activation", equals: "FAILED" } },
    ],
  },
  stages: [{ name: "Registration" }, { name: "Activation" }, { name: "Delivered", requiresDocuments: true }],
  documents: [
    { name: "Signed SIM registration forms", required: true },
    { name: "Delivery / handover note", required: true, isOutput: true },
  ],
  tasks: [{ title: "Register and activate the SIMs", dueOffsetDays: 1 }],
  handoverChecks: [{ key: "sims_delivered", label: "Every SIM (or eSIM QR code) was delivered to the customer" }],
  validate: (d, lines) => {
    const errors: string[] = [];
    if (d.simType === "Physical SIM" && d.delivery === "eSIM QR code by email") errors.push("Physical SIMs can't be sent by email -- choose collection or delivery.");
    lines.forEach((l, i) => {
      if (l.status === "ACTIVE" && !l.reference) errors.push(`SIM ${i + 1}: enter the ICCID before marking it active.`);
    });
    const iccids = lines.map((l) => l.reference).filter(Boolean);
    if (new Set(iccids).size !== iccids.length) errors.push("The same ICCID is entered twice.");
    const phones = lines.map((l) => l.data.phoneNumber).filter((p): p is string => typeof p === "string");
    if (new Set(phones).size !== phones.length) errors.push("The same phone number is entered twice.");
    return errors;
  },
  handoverBlockers: (d, lines) => {
    const out: string[] = [];
    if (typeof d.quantity === "number" && lines.length !== d.quantity) out.push(`${lines.length} of ${d.quantity} SIM users entered`);
    const failed = lines.filter((l) => l.status === "FAILED").length;
    const pending = lines.filter((l) => l.status !== "ACTIVE" && l.status !== "FAILED").length;
    if (pending) out.push(`${pending} SIM(s) not activated yet`);
    if (failed) out.push(`${failed} SIM(s) failed -- replace them or lower the number`);
    return out;
  },
};
