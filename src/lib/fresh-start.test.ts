import { describe, expect, it } from "vitest";
import { pickByCodes } from "./fresh-start";

const rows = [{ code: "ACU" }, { code: "HOR" }, { code: "SO-1001" }];

describe("fresh start: naming test master data to remove", () => {
  it("removes nothing unless asked", () => {
    expect(pickByCodes(rows, undefined, "customer code")).toEqual([]);
    expect(pickByCodes(rows, "  ", "customer code")).toEqual([]);
  });
  it("takes all, or exactly the codes named (any case)", () => {
    expect(pickByCodes(rows, "all", "customer code")).toEqual(rows);
    expect(pickByCodes(rows, "acu, so-1001", "code")).toEqual([{ code: "ACU" }, { code: "SO-1001" }]);
  });
  it("refuses an unknown code instead of guessing", () => {
    expect(pickByCodes(rows, "ACU,XYZ", "customer code")).toEqual({ error: "Unknown customer code: XYZ. Use the codes shown in the report." });
  });
});
