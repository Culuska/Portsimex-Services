import { describe, expect, it } from "vitest";
import { grantFor } from "./permission-catalog";
import { roleSummary } from "./role-summary";

describe("role card", () => {
  it("an officer sees their job types, scope, and where work goes next", () => {
    const g = grantFor("STAFF", { permissions: ["jobs.view", "jobs.manage", "expenses.create"], jobCategories: ["LOGISTICS", "TRANSPORT"], assignedJobsOnly: true, approvalLimit: null });
    const r = roleSummary(g, "Logistics Officer");
    expect(r.title).toBe("Logistics Officer");
    expect(r.jobTypes).toBe("Logistics & Freight, Transport");
    expect(r.scope).toBe("Only the jobs given to you");
    expect(r.can).toContain("Request money for a job");
    expect(r.can).not.toContain("Approve money requests");
    expect(r.handsOff.join(" ")).toMatch(/Operations Manager reviews it/);
  });
  it("a manager's approval limit is shown; Super Admin sees everything", () => {
    const m = roleSummary(grantFor("STAFF", { permissions: ["jobs.view", "expenses.approve", "jobs.supervise"], jobCategories: [], assignedJobsOnly: false, approvalLimit: 2000 }), "Operations Manager");
    expect(m.can).toContain("Approve money requests up to 2000.00");
    expect(m.jobTypes).toBe("All services");
    const a = roleSummary(grantFor("ADMIN", null), null);
    expect(a.title).toBe("Super Admin");
    expect(a.can).toContain("Manage users and roles");
  });
});
