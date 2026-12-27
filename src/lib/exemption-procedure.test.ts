import { describe, expect, it } from "vitest";
import { appendNote, exemptionProcedure, jobExemptionRoute, linkedExemptionNumber, parseRoute, routeLabel } from "./exemption-procedure";
import { STAGE_EVENTS, stagesToAutoComplete } from "./case-status";

const names = (route: Parameters<typeof exemptionProcedure>[0]) => exemptionProcedure(route).stages.map((s) => s.name);

describe("exemption ministry route", () => {
  it("Finance only: Foreign Affairs writes straight to Finance", () => {
    const n = names([]);
    expect(n.indexOf("Submitted to Ministry of Foreign Affairs")).toBeLessThan(n.indexOf("Foreign Affairs letter to Ministry of Finance"));
    expect(n.some((x) => /Health|Security|Justice/.test(x))).toBe(false);
  });

  it("each line ministry goes out from and back to Foreign Affairs, before Finance", () => {
    const n = names(["Ministry of Health", "Ministry of Security"]);
    const at = (x: string) => n.indexOf(x);
    expect(at("Forwarded by Foreign Affairs to Ministry of Security")).toBeGreaterThan(at("Submitted to Ministry of Foreign Affairs"));
    expect(at("Returned by Ministry of Security to Foreign Affairs")).toBeGreaterThan(at("Ministry of Security review"));
    expect(at("Returned by Ministry of Health to Foreign Affairs")).toBeGreaterThan(at("Ministry of Health review"));
    expect(at("Foreign Affairs letter to Ministry of Finance")).toBeGreaterThan(at("Returned by Ministry of Health to Foreign Affairs"));
    // Finance gives the final decision -- nothing returns from Finance to Foreign Affairs.
    expect(n.some((x) => /Returned by Ministry of Finance/.test(x))).toBe(false);
    expect(new Set(n).size).toBe(n.length);
  });

  it("documents: one official output, a clearance letter per line ministry", () => {
    const d = exemptionProcedure(["Ministry of Justice"]).documents;
    expect(d.filter((x) => x.isOutput).map((x) => x.name)).toEqual(["Tax exemption certificate"]);
    expect(d.some((x) => x.name === "Ministry of Justice clearance letter")).toBe(true);
  });

  it("case events still move the right stages", () => {
    const stages = names(["Ministry of Health"]).map((name, i) => ({ id: String(i), name, position: i, status: i < 2 ? "DONE" : "PENDING" }));
    expect(stagesToAutoComplete(stages, STAGE_EVENTS.SUBMITTED).map((s) => s.name)).toEqual(["Submitted to Ministry of Foreign Affairs"]);
    const atFinance = stages.map((s) => ({ ...s, status: s.name === "Ministry of Finance review" || s.position > stages.find((x) => x.name === "Ministry of Finance review")!.position ? "PENDING" : "DONE" }));
    expect(stagesToAutoComplete(atFinance, STAGE_EVENTS.DECIDED).map((s) => s.name)).toEqual(["Ministry of Finance review", "Exemption approved by Ministry of Finance"]);
  });

  it("parses and labels the route", () => {
    const offered = ["Ministry of Health", "Ministry of Justice", "Ministry of Livestock"];
    expect(parseRoute(["Ministry of Justice", "nonsense", "Ministry of Health"], offered)).toEqual(["Ministry of Health", "Ministry of Justice"]);
    // Older jobs stored codes; Foreign Affairs / Finance can never be a line ministry.
    expect(parseRoute(["JUSTICE", "Ministry of Finance"], [...offered, "Ministry of Finance"])).toEqual(["Ministry of Justice"]);
    expect(jobExemptionRoute({})).toBeNull();
    expect(jobExemptionRoute({ exemptionRoute: [] })).toEqual([]);
    expect(jobExemptionRoute({ exemptionRoute: ["HEALTH"] })).toEqual(["Ministry of Health"]);
    expect(jobExemptionRoute({ exemptionRoute: ["Ministry of Livestock"] })).toEqual(["Ministry of Livestock"]);
    expect(routeLabel([])).toBe("Foreign Affairs → Finance");
    expect(routeLabel(["Ministry of Health"])).toBe("Foreign Affairs → Health → Foreign Affairs → Finance");
    // A ministry the admin added gets the same out-and-back steps and letter.
    expect(names(["Ministry of Livestock"])).toContain("Returned by Ministry of Livestock to Foreign Affairs");
  });

  it("shares the operation's serial number", () => {
    expect(linkedExemptionNumber("JOB-LOG-2026-0004", new Set())).toBe("JOB-LOG-2026-0004-EX");
    expect(linkedExemptionNumber("JOB-LOG-2026-0004", new Set(["JOB-LOG-2026-0004-EX"]))).toBe("JOB-LOG-2026-0004-EX2");
  });

  it("keeps a dated note log", () => {
    const d = new Date("2026-11-03T10:00:00Z");
    const one = appendNote(null, "Called MoFA", d, "Jejey");
    expect(one).toBe("2026-11-03 · Jejey: Called MoFA");
    expect(appendNote(one, "Waiting", d, null).split("\n")).toHaveLength(2);
  });
});

import { exemptionEvidenceBlocker } from "./exemption-procedure";
describe("approval evidence", () => {
  const doc = (name: string, received = false, waived = false) => ({ name, received, waived });
  it("a ministry's return needs its clearance letter (a manager's waiver is accepted)", () => {
    expect(exemptionEvidenceBlocker("Returned by Ministry of Health to Foreign Affairs", [doc("Ministry of Health clearance letter")])).toMatch(/evidence missing/);
    expect(exemptionEvidenceBlocker("Returned by Ministry of Health to Foreign Affairs", [doc("Ministry of Health clearance letter", true)])).toBeNull();
    expect(exemptionEvidenceBlocker("Returned by Ministry of Health to Foreign Affairs", [doc("Ministry of Health clearance letter", false, true)])).toBeNull();
  });
  it("final approval needs real evidence -- a waiver is not enough", () => {
    const stage = "Exemption approved by Ministry of Finance";
    expect(exemptionEvidenceBlocker(stage, [doc("Ministry of Finance approval letter", false, true)])).toMatch(/can't be marked approved/);
    expect(exemptionEvidenceBlocker(stage, [doc("Ministry of Finance approval letter", true)], { authorisationNumber: "MOF/1" })).toBeNull();
    expect(exemptionEvidenceBlocker(stage, [doc("Tax exemption certificate", true)], { authorisationNumber: "MOF/1" })).toBeNull();
  });
  it("other stages are not affected", () => {
    expect(exemptionEvidenceBlocker("Ministry of Health review", [])).toBeNull();
  });
});

import { checkExemptionRecord, dutyPayable, type ExemptionRecord } from "./exemption-procedure";

describe("exemption record", () => {
  const rec = (x: Partial<ExemptionRecord> = {}): ExemptionRecord => ({ authorisationNumber: null, authorisationDate: null, dutyCurrency: "USD", dutyAssessed: null, dutyExempted: null, deliveredTo: null, deliveredAt: null, receivedBy: null, ...x });
  it("duty payable is assessed minus exempted", () => {
    expect(dutyPayable(rec({ dutyAssessed: 12000.5, dutyExempted: 9000.25 }))).toBe(3000.25);
    expect(dutyPayable(rec())).toBeNull();
  });
  it("checks the record", () => {
    expect(checkExemptionRecord(rec())).toBeNull();
    expect(checkExemptionRecord(rec({ dutyAssessed: 100, dutyExempted: 150 }))).toMatch(/can't be more/);
    expect(checkExemptionRecord(rec({ deliveredTo: "Seaport customs" }))).toMatch(/delivery date and who received/);
    expect(checkExemptionRecord(rec({ authorisationDate: "2027-01-02" }))).toMatch(/authorisation number/);
  });
  it("final approval needs the authorisation number; delivery needs who, when and the receipt", () => {
    const letter = { name: "Ministry of Finance approval letter", received: true, waived: false };
    expect(exemptionEvidenceBlocker("Exemption approved by Ministry of Finance", [letter], {})).toMatch(/authorisation number/);
    expect(exemptionEvidenceBlocker("Exemption approved by Ministry of Finance", [letter], { authorisationNumber: "MOF/EX/2027/118" })).toBeNull();
    expect(exemptionEvidenceBlocker("Delivered to client", [], {})).toMatch(/who received it/);
    const delivered = { deliveredTo: "Seaport customs", deliveredAt: "2027-01-20", receivedBy: "Customs officer Ali" };
    expect(exemptionEvidenceBlocker("Delivered to client", [{ name: "Delivery receipt (signed)", received: false, waived: false }], delivered)).toMatch(/signed delivery receipt/);
    expect(exemptionEvidenceBlocker("Delivered to client", [{ name: "Delivery receipt (signed)", received: true, waived: false }], delivered)).toBeNull();
    // Jobs opened before the receipt was on the checklist
    expect(exemptionEvidenceBlocker("Delivered to client", [], delivered)).toBeNull();
    expect(exemptionEvidenceBlocker("Returned by Ministry of Livestock to Foreign Affairs", [])).toMatch(/Ministry of Livestock clearance letter/);
  });
});
