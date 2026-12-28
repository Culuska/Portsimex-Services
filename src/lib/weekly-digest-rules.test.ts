import { describe, expect, it } from "vitest";
import { digestSubject, digestText, type DigestFacts } from "./weekly-digest-rules";

const base: DigestFacts = { name: "Omar", weekOf: "Jan 2, 2027", inProgress: 4, overdue: 1, dueThisWeek: 2, waitingFinance: 1, doneWeek: 3, todo: [{ what: "Start work", ref: "JOB-IMP-2027-0001", customer: "Acuity", due: "Jan 1, 2027", state: "overdue" }], todoTotal: 1, team: null };

describe("weekly job email", () => {
  it("leads with overdue work in the subject", () => {
    expect(digestSubject(base)).toBe("Your jobs this week -- 1 overdue, 4 in progress, 1 to do");
  });
  it("lists the person's figures, their to-dos and links", () => {
    const t = digestText(base, "https://example.app");
    expect(t).toContain("Hello Omar,");
    expect(t).toContain("- Overdue: 1  <-- please update these first");
    expect(t).toContain("- Start work -- JOB-IMP-2027-0001 (Acuity · due Jan 1, 2027 · OVERDUE)");
    expect(t).toContain("https://example.app/my-work");
    expect(t).not.toContain("YOUR TEAM");
  });
  it("adds the team picture for managers", () => {
    const t = digestText({ ...base, team: { inProgress: 20, overdue: 5, unassigned: 2, notSent: 3, toApprove: 1 } }, "https://x");
    expect(t).toContain("- Jobs in progress: 20 (5 overdue)");
    expect(t).toContain("- Completed jobs to review and send to Finance: 3");
  });
});
