import { redirect } from "next/navigation";
import { requireUser } from "@/lib/session";
import { hasPermission, type Permission } from "@/lib/permission-catalog";
import { DashTabs } from "@/components/dashboard/kit";
import OperationsDashboard from "@/components/dashboard/OperationsDashboard";
import FinanceDashboard from "@/components/dashboard/FinanceDashboard";
import ManagementDashboard from "@/components/dashboard/ManagementDashboard";

export const dynamic = "force-dynamic";

// Scoped roles land on their own portal -- these dashboards show
// company-wide operational and financial data that isn't appropriate for them.
const ROLE_HOME: Record<string, string> = {
  VENDOR: "/my-shipments",
  MINISTRY_OFFICER: "/ministry",
  MINISTRY_REGISTRAR: "/ministries",
  LOGISTICS_STAFF: "/deliveries",
  CUSTOMER: "/portal",
};

type View = "operations" | "finance" | "management";
const LABEL: Record<View, string> = { operations: "Operations", finance: "Finance", management: "Management" };

// Dashboard: Operations for operations staff, Finance for Finance staff,
// Management for managers and the owner -- with tabs to the others they may see.
export default async function DashboardPage({ searchParams }: { searchParams: Promise<{ view?: string; range?: string; type?: string; account?: string; method?: string; client?: string }> }) {
  const me = await requireUser();
  const home = ROLE_HOME[me.role];
  if (home) redirect(home);
  const sp = await searchParams;
  const can = (p: Permission) => hasPermission(me.grant, p);

  const allowed: View[] = [];
  if (can("jobs.view")) allowed.push("operations");
  if (can("invoices.view") || can("finance.view") || can("reports.financial")) allowed.push("finance");
  if (can("reports.operational")) allowed.push("management");
  if (allowed.length === 0) redirect("/my-work");

  // Default: the owner and operations managers see the company; Finance people
  // (who don't run jobs) see Finance; everyone else Operations.
  const preferred: View =
    allowed.includes("management") && (me.grant.fullAccess || can("jobs.supervise")) ? "management" : allowed.includes("finance") && !can("jobs.manage") ? "finance" : allowed.includes("operations") ? "operations" : allowed[0];
  const view: View = allowed.includes(sp.view as View) ? (sp.view as View) : preferred;
  const tabs = <DashTabs current={view} views={allowed.map((v) => ({ key: v, label: LABEL[v] }))} />;

  if (view === "finance") return <FinanceDashboard me={me} tabs={tabs} range={sp.range} filters={{ type: sp.type, account: sp.account, method: sp.method, client: sp.client }} />;
  if (view === "management") return <ManagementDashboard me={me} tabs={tabs} range={sp.range} />;
  return <OperationsDashboard me={me} tabs={tabs} />;
}
