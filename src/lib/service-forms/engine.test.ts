import { describe, expect, it } from "vitest";
import { conditionMet, displayValue, parseServiceForm, readFormData } from "./engine";
import { IMPORT_FORM } from "./forms/import";
import type { ServiceForm } from "./types";

const lists = { ARRIVAL_POINTS: ["Mogadishu Port", "Aden Adde Airport (Mogadishu)"] };

const importAnswers = {
  originCountry: "UAE",
  mode: "SEA",
  arrivalPoint: "Mogadishu Port",
  shipmentType: "FCL",
  containerCount: "2",
  containerSize: "40ft",
  weightKg: "24000",
  commodity: "Generators",
  cargoValue: "85000",
  currency: "USD",
  consignee: "Acuity Ltd",
  dangerousGoods: "no",
  temperatureControl: "no",
  customsClearance: "yes",
  dutyExemption: "no",
  inlandDelivery: "no",
  warehousing: "no",
  insurance: "no",
};

describe("conditions", () => {
  it("equals, in and filled", () => {
    expect(conditionMet({ field: "a", equals: "yes" }, { a: "yes" })).toBe(true);
    expect(conditionMet({ field: "a", equals: "yes" }, { a: "no" })).toBe(false);
    expect(conditionMet({ field: "a", in: ["x", "y"] }, { a: ["z", "y"] })).toBe(true);
    expect(conditionMet({ field: "a", filled: true }, {})).toBe(false);
    expect(conditionMet(undefined, {})).toBe(true);
  });
});

describe("import form", () => {
  it("parses a complete order and types the values", () => {
    const r = parseServiceForm(IMPORT_FORM, importAnswers, [], lists);
    expect(r.errors).toEqual([]);
    expect(r.details.containerCount).toBe(2);
    expect(r.details.weightKg).toBe(24000);
    expect(r.details.mode).toBe("SEA");
  });

  it("never saves hidden fields, even when a value was sent", () => {
    const r = parseServiceForm(IMPORT_FORM, { ...importAnswers, unNumber: "UN1234", deliveryAddress: "Somewhere", insuredValue: "5000" }, [], lists);
    expect(r.errors).toEqual([]);
    expect(r.details).not.toHaveProperty("unNumber");
    expect(r.details).not.toHaveProperty("deliveryAddress");
    expect(r.details).not.toHaveProperty("insuredValue");
  });

  it("requires a shown conditional field", () => {
    const r = parseServiceForm(IMPORT_FORM, { ...importAnswers, dangerousGoods: "yes" }, [], lists);
    expect(r.errors).toEqual(expect.arrayContaining(["UN number is required.", "Dangerous goods class is required."]));
  });

  it("container fields only for FCL", () => {
    const r = parseServiceForm(IMPORT_FORM, { ...importAnswers, shipmentType: "Break-bulk" }, [], lists);
    expect(r.errors).toEqual([]);
    expect(r.details).not.toHaveProperty("containerCount");
  });

  it("rejects values outside the lists and mismatched mode / shipment type", () => {
    expect(parseServiceForm(IMPORT_FORM, { ...importAnswers, arrivalPoint: "Nowhere" }, [], lists).errors[0]).toMatch(/Arrival point/);
    expect(parseServiceForm(IMPORT_FORM, { ...importAnswers, mode: "AIR" }, [], lists).errors[0]).toMatch(/Air shipments/);
  });
});

const rowsForm: ServiceForm = {
  ...IMPORT_FORM,
  sections: [{ title: "x", fields: [{ key: "count", label: "Number of passports", type: "number", required: true, min: 1 }] }],
  lines: {
    kind: "PASSPORT",
    title: "Passports",
    itemLabel: "Passport",
    countFrom: "count",
    referenceKey: "passportNo",
    statusKey: "status",
    fields: [
      { key: "name", label: "Full name", type: "text", required: true },
      { key: "passportNo", label: "Passport no.", type: "text", required: true },
      { key: "status", label: "Status", type: "select", options: ["RECEIVED", "RETURNED"] },
    ],
  },
  validate: undefined,
};

describe("repeating rows", () => {
  it("demands exactly the requested number of rows and maps reference / status", () => {
    const rows = [
      { values: { name: "A", passportNo: "P1", status: "RECEIVED" } },
      { values: { name: "", passportNo: "", status: "" } },
    ];
    const r = parseServiceForm(rowsForm, { count: "2" }, rows, {});
    expect(r.errors).toEqual(["Enter exactly 2 passports (1 filled in)."]);
    const ok = parseServiceForm(rowsForm, { count: "1" }, rows, {});
    expect(ok.errors).toEqual([]);
    expect(ok.lines).toEqual([{ id: undefined, data: { name: "A", passportNo: "P1", status: "RECEIVED" }, reference: "P1", amount: null, status: "RECEIVED" }]);
  });

  it("labels row errors with the row number", () => {
    const r = parseServiceForm(rowsForm, { count: "1" }, [{ values: { name: "B", passportNo: "" } }], {});
    expect(r.errors).toEqual(["Passport 1: Passport no. is required."]);
  });
});

describe("reading form data", () => {
  it("reads f.* and l.<row>.* names", () => {
    const fd = new FormData();
    fd.append("f.count", "1");
    fd.append("l.0.name", "A");
    fd.append("l.0.passportNo", "P1");
    fd.append("l.0.id", "line1");
    const { input, rows } = readFormData(rowsForm, fd, 1);
    expect(input.count).toBe("1");
    expect(rows).toEqual([{ id: "line1", values: { name: "A", passportNo: "P1", status: "" } }]);
  });
  it("shows stored values in plain words", () => {
    const mode = IMPORT_FORM.sections[0].fields.find((f) => f.key === "mode")!;
    expect(displayValue(mode, "SEA")).toBe("Sea");
    expect(displayValue({ key: "x", label: "x", type: "yesno" }, "no")).toBe("No");
  });
});

import { EXPORT_FORM } from "./forms/export";

describe("export form", () => {
  const base = {
    originCity: "Hargeisa",
    departurePoint: "Berbera Port",
    mode: "SEA",
    destinationCountry: "UAE",
    cargoReadyDate: "2027-01-10",
    shipmentType: "Break-bulk",
    weightKg: "12000",
    commodity: "Frankincense",
    cargoValue: "40000",
    currency: "USD",
    shipper: "Somali Gum Co.",
    consignee: "Dubai Trading LLC",
    pickup: "no",
    exportDocs: "no",
  };
  const lists = { ARRIVAL_POINTS: ["Berbera Port"] };
  it("parses an order; pickup details only when Portsimex collects", () => {
    const r = parseServiceForm(EXPORT_FORM, { ...base, pickupAddress: "ignored" }, [], lists);
    expect(r.errors).toEqual([]);
    expect(r.details).not.toHaveProperty("pickupAddress");
    const r2 = parseServiceForm(EXPORT_FORM, { ...base, pickup: "yes" }, [], lists);
    expect(r2.errors).toEqual(expect.arrayContaining(["Pickup address is required.", "Pickup date is required."]));
  });
  it("certificates are a checked list", () => {
    const ok = parseServiceForm(EXPORT_FORM, { ...base, certificates: ["Certificate of origin", "Phytosanitary certificate"] }, [], lists);
    expect(ok.details.certificates).toEqual(["Certificate of origin", "Phytosanitary certificate"]);
    expect(parseServiceForm(EXPORT_FORM, { ...base, certificates: ["Made up"] }, [], lists).errors[0]).toMatch(/not one of the choices/);
  });
});
