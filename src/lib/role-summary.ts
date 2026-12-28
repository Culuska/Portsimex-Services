// What a person's role means, in plain words: which jobs they handle, what
// they can do, and who takes the work next. Pure module (unit tested); used
// by the dashboard "My role" card and the Operations summary team board.
import type { Grant, Permission } from "./permission-catalog";

const CATEGORY_LABELS: Record<string, string> = {
  LOGISTICS: "Logistics & Freight",
  TRANSPORT: "Transport",
  GOVERNMENT_TAX: "Government & Tax",
  VEHICLE: "Vehicle Services",
  IMMIGRATION: "Immigration Support",
  COMMUNICATION: "Communication Services",
  OTHER: "Other",
};

// The abilities worth naming on a role card, most operational first.
const ABILITIES: [Permission, string][] = [
  ["requests.approve", "Approve customer requests and open jobs"],
  ["quotes.manage", "Prepare and send quotations"],
  ["jobs.manage", "Work on jobs: steps, documents and order details"],
  ["jobs.supervise", "Review completed jobs and send them to Finance"],
  ["expenses.create", "Request money for a job"],
  ["expenses.approve", "Approve money requests"],
  ["payments.authorize", "Authorize over-budget exceptions and large payments"],
  ["expenses.pay", "Pay approved money requests"],
  ["invoices.manage", "Accept handovers from Operations and invoice customers"],
  ["payments.record", "Record customer payments"],
  ["finance.banking", "Cash, bank, cheques and bank reconciliation"],
  ["reports.financial", "Accounting and financial reports"],
  ["clients.manage", "Add and edit customers"],
  ["vendors.manage", "Add and edit suppliers"],
  ["catalog.manage", "Edit services, procedures and prices"],
  ["settings.manage", "Change approval limits and security settings"],
  ["users.manage", "Manage users and roles"],
];

export type RoleSummary = {
  title: string;
  jobTypes: string;
  scope: string;
  can: string[];
  handsOff: string[];
};

const holds = (g: Grant, p: Permission) => g.fullAccess || g.permissions.includes(p);

export function roleSummary(grant: Grant, title: string | null): RoleSummary {
  const can = ABILITIES.filter(([p]) => holds(grant, p) && (p !== "users.manage" || grant.superAdmin)).map(([p, label]) =>
    p === "expenses.approve" && grant.approvalLimit !== null ? `${label} up to ${grant.approvalLimit.toFixed(2)}` : label,
  );
  const jobTypes = grant.fullAccess || grant.jobCategories.length === 0 ? "All services" : grant.jobCategories.map((c) => CATEGORY_LABELS[c] ?? c).join(", ");
  const scope = !holds(grant, "jobs.view") ? "No access to jobs" : grant.assignedJobsOnly ? "Only the jobs given to you" : "Every job of these services";

  // Who picks the work up next, so nobody wonders where it goes.
  const handsOff: string[] = [];
  if (holds(grant, "jobs.manage") && !holds(grant, "jobs.supervise")) handsOff.push("When a job is finished, mark it completed: an Operations Manager reviews it and sends it to Finance.");
  if (holds(grant, "expenses.create") && !holds(grant, "expenses.approve")) handsOff.push("Money you request is approved by an Operations Manager, then paid by Finance.");
  if (holds(grant, "jobs.supervise") && !holds(grant, "invoices.manage")) handsOff.push("Jobs you send to Finance are checked and invoiced by the Finance team.");
  if (holds(grant, "expenses.approve")) handsOff.push("You can never approve your own requests -- another manager does.");
  if (holds(grant, "invoices.manage")) handsOff.push("Invoices above the approval limit need a second person before they are issued.");
  return { title: grant.superAdmin ? "Super Admin" : (title ?? "Staff"), jobTypes, scope, can, handsOff };
}
