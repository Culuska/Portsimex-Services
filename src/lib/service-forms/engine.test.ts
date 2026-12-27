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
    dangerousGoods: "no",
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

import { MEV_FORM } from "./forms/mev";

describe("MEV form", () => {
  const order = { passportCount: "2", visaValidity: "1 year", processing: "Normal", sponsor: "UNDP", invitationLetter: "no", handover: "Courier", returnTo: "Amina, 615000000" };
  const lists = { VISA_VALIDITY: ["1 year"] };
  const row = (n: string, extra: Record<string, string> = {}) => ({ values: { fullName: `Person ${n}`, nationality: "Kenyan", passportNo: `P${n}`, passportExpiry: "2030-01-01", ...extra } });
  it("needs exactly as many passport rows as passports ordered", () => {
    expect(parseServiceForm(MEV_FORM, order, [row("1")], lists).errors).toEqual(["Enter exactly 2 passports (1 filled in)."]);
    const ok = parseServiceForm(MEV_FORM, order, [row("1"), row("2")], lists);
    expect(ok.errors).toEqual([]);
    expect(ok.lines.map((l) => l.reference)).toEqual(["P1", "P2"]);
  });
  it("rejects expired and duplicate passports, and returns without a decision", () => {
    const r = parseServiceForm(MEV_FORM, order, [row("1", { passportExpiry: "2020-01-01" }), row("1", { returned: "yes" })], lists);
    expect(r.errors).toEqual(expect.arrayContaining(["Passport 1: the passport has expired.", "Passport 2: passport no. P1 is entered twice.", "Passport 2: record the decision before marking it returned."]));
  });
  it("blocks Finance until every passport is decided and returned", () => {
    const d = { passportCount: 2 };
    expect(MEV_FORM.handoverBlockers!(d, [{ data: { decision: "Approved", returned: "yes" }, status: "Approved", reversalOfId: null, reversedBy: false }])).toEqual(["1 of 2 passports recorded"]);
    const both = [
      { data: { decision: "Approved", returned: "yes" }, status: "Approved", reversalOfId: null, reversedBy: false },
      { data: { decision: "Pending" }, status: "Pending", reversalOfId: null, reversedBy: false },
    ];
    expect(MEV_FORM.handoverBlockers!(d, both)).toEqual(["1 passport(s) without a decision", "1 passport(s) not returned"]);
    both[1].data = { decision: "Refused", returned: "yes" };
    expect(MEV_FORM.handoverBlockers!(d, both)).toEqual([]);
  });
});

import { EXPEDITION_FORM } from "./forms/expedition";
import { IMMIGRATION_FORM } from "./forms/immigration";

describe("expedition form", () => {
  const no = { airportPickup: "no", accommodation: "no", groundTransport: "no", meals: "no", security: "no", interpreter: "no", domesticFlights: "no" };
  const base = { people: "5", internationalStaff: "3", nationalStaff: "2", destinations: "Mogadishu, Baidoa", startDate: "2027-02-01", endDate: "2027-02-07", purpose: "Assessment", teamLeader: "Dr. Ali", ...no };
  it("staff breakdown must equal the total", () => {
    expect(parseServiceForm(EXPEDITION_FORM, base, [], {}).errors).toEqual([]);
    expect(parseServiceForm(EXPEDITION_FORM, { ...base, nationalStaff: "1" }, [], {}).errors[0]).toMatch(/must equal the number of people \(5\)/);
  });
  it("end date after start; passenger list must match when given", () => {
    expect(parseServiceForm(EXPEDITION_FORM, { ...base, endDate: "2027-01-01" }, [], {}).errors).toContain("The end date is before the start date.");
    const rows = [{ values: { fullName: "A", staffType: "International" } }, { values: { fullName: "B", staffType: "National" } }];
    expect(parseServiceForm(EXPEDITION_FORM, base, rows, {}).errors).toContain("The passenger list has 2 people; the mission has 5.");
  });
  it("service details only when the service is wanted", () => {
    const r = parseServiceForm(EXPEDITION_FORM, { ...base, security: "yes" }, [], {});
    expect(r.errors).toContain("Escort size (guards / vehicles) is required.");
    expect(parseServiceForm(EXPEDITION_FORM, { ...base, languages: "Somali" }, [], {}).details).not.toHaveProperty("languages");
  });
});

describe("immigration form", () => {
  const base = { serviceType: "Visa extension", applicantCount: "1", duration: "3 months", organisation: "WFP" };
  const lists = { DURATIONS: ["3 months"], GOVERNMENT_OFFICES: ["Immigration Department"] };
  const row = { values: { fullName: "A B", nationality: "Ugandan", passportNo: "B123", passportExpiry: "2031-01-01" } };
  it("employer letter asked only for work / residence permits", () => {
    expect(parseServiceForm(IMMIGRATION_FORM, base, [row], lists).errors).toEqual([]);
    expect(parseServiceForm(IMMIGRATION_FORM, { ...base, serviceType: "Work permit" }, [row], lists).errors).toContain("Employer letter provided? is required.");
  });
  it("blocks Finance until every applicant has an outcome", () => {
    expect(IMMIGRATION_FORM.handoverBlockers!({ applicantCount: 1 }, [{ data: { outcome: "Pending" }, status: "Pending", reversalOfId: null, reversedBy: false }])).toEqual(["1 applicant(s) without an outcome"]);
    expect(IMMIGRATION_FORM.handoverBlockers!({ applicantCount: 1 }, [{ data: { outcome: "Approved" }, status: "Approved", reversalOfId: null, reversedBy: false }])).toEqual([]);
  });
});

import { TRANSPORT_FORM } from "./forms/transport";

describe("inland transport form", () => {
  const base = { pickupAddress: "Port gate", deliveryAddress: "Afgoye site", pickupAt: "2027-01-12T08:00", tripType: "One way", cargoType: "Container", containerSize: "40ft", containerCount: "1", weightKg: "20000", trucks: "1", crane: "no", forklift: "no", labour: "no", escort: "no" };
  const lists = { VEHICLE_TYPES: ["Heavy truck"] };
  it("container size only for containers; dimensions only for other cargo", () => {
    const r = parseServiceForm(TRANSPORT_FORM, { ...base, dimensions: "ignored" }, [], lists);
    expect(r.errors).toEqual([]);
    expect(r.details).not.toHaveProperty("dimensions");
    const g = parseServiceForm(TRANSPORT_FORM, { ...base, cargoType: "Heavy equipment", dimensions: "6 x 2.5 x 3" }, [], lists);
    expect(g.details).not.toHaveProperty("containerSize");
    expect(g.details.dimensions).toBe("6 x 2.5 x 3");
  });
  it("no more trucks than ordered, no repeated plates; Finance waits for every truck", () => {
    const t = (plate: string) => ({ values: { plate, driverName: "Ali", driverPhone: "+252 61 111 1111" } });
    expect(parseServiceForm(TRANSPORT_FORM, base, [t("A1"), t("B2")], lists).errors[0]).toMatch(/2 trucks entered but 1 ordered/);
    expect(parseServiceForm(TRANSPORT_FORM, { ...base, trucks: "2" }, [t("A1"), t("A1")], lists).errors).toContain("The same truck plate is entered twice.");
    expect(TRANSPORT_FORM.handoverBlockers!({ trucks: 2 }, [{ data: {}, status: null, reversalOfId: null, reversedBy: false }])).toEqual(["1 of 2 trucks recorded (plate, driver and phone)"]);
  });
});

import { CAR_RENTAL_FORM } from "./forms/car-rental";

describe("car rental form", () => {
  const lists = { VEHICLE_TYPES: ["SUV / 4x4"] };
  const base = { vehicleType: "SUV / 4x4", vehicles: "1", driverOption: "With driver", pickupAt: "2027-01-10T09:00", returnAt: "2027-01-15T09:00", pickupLocation: "Office", returnLocation: "Office", airportPickup: "no", usageArea: "Within the city", escort: "no" };
  it("licence only for self-drive, and must last the rental", () => {
    const r = parseServiceForm(CAR_RENTAL_FORM, { ...base, licenceNo: "ignored" }, [], lists);
    expect(r.errors).toEqual([]);
    expect(r.details).not.toHaveProperty("licenceNo");
    const s = parseServiceForm(CAR_RENTAL_FORM, { ...base, driverOption: "Self-drive", licenceNo: "DL-1", licenceExpiry: "2027-01-12" }, [], lists);
    expect(s.errors).toContain("The driving licence expires before the rental ends.");
    expect(parseServiceForm(CAR_RENTAL_FORM, { ...base, returnAt: "2027-01-09T09:00" }, [], lists).errors).toContain("The return must be after the pickup.");
  });
  it("return fields only once returned; odometer can't go down; Finance waits for every return", () => {
    const row = { registration: "SO-77", driverName: "Ali", driverPhone: "+252 61 222 3333", odometerOut: "1000", fuelOut: "Full" };
    const out = parseServiceForm(CAR_RENTAL_FORM, base, [{ values: { ...row, returned: "no", odometerIn: "5" } }], lists);
    expect(out.errors).toEqual([]);
    expect(out.lines[0].data).not.toHaveProperty("odometerIn");
    const back = parseServiceForm(CAR_RENTAL_FORM, base, [{ values: { ...row, returned: "yes", returnedAt: "2027-01-15T08:00", odometerIn: "900", fuelIn: "1/2" } }], lists);
    expect(back.errors).toContain("Vehicle 1: the return odometer is lower than at handover.");
    expect(CAR_RENTAL_FORM.handoverBlockers!({ vehicles: 2 }, [{ data: {}, status: "no", reversalOfId: null, reversedBy: false }])).toEqual(["1 of 2 vehicles handed over", "1 vehicle(s) not returned yet"]);
  });
});

import { SIM_FORM } from "./forms/sim";
import { TOPUP_FORM, billableTopUp } from "./forms/topup";
import { protectedLine } from "./rules";

describe("new SIM card form", () => {
  const lists = { OPERATORS: ["Hormuud"] };
  const base = { operator: "Hormuud", quantity: "2", simType: "Physical SIM", plan: "Data only", initialTopUp: "no", delivery: "Collect at the Portsimex office" };
  const user = (extra = {}) => ({ values: { userName: "Amina Yusuf", idType: "Passport", idNumber: "P123", ...extra } });
  it("exactly one row per SIM; phone only once active; ICCID needed to activate", () => {
    expect(parseServiceForm(SIM_FORM, base, [user()], lists).errors).toContain("Enter exactly 2 SIMs (1 filled in).");
    const r = parseServiceForm(SIM_FORM, base, [user({ phoneNumber: "+252 61 000 0000" }), user({ idNumber: "P2" })], lists);
    expect(r.errors).toEqual([]);
    expect(r.lines[0].data).not.toHaveProperty("phoneNumber");
    expect(parseServiceForm(SIM_FORM, base, [user({ activation: "ACTIVE", phoneNumber: "+252 61 000 0001" }), user()], lists).errors).toContain("SIM 1: enter the ICCID before marking it active.");
    expect(parseServiceForm(SIM_FORM, { ...base, delivery: "eSIM QR code by email", qrEmail: "x@y.so" }, [user(), user()], lists).errors[0]).toMatch(/Physical SIMs can't be sent by email/);
  });
  it("Finance waits until every SIM is active", () => {
    const l = (status: string | null) => ({ data: {}, status, reversalOfId: null, reversedBy: false });
    expect(SIM_FORM.handoverBlockers!({ quantity: 2 }, [l("ACTIVE"), l("FAILED")])).toEqual(["1 SIM(s) failed -- replace them or lower the number"]);
    expect(SIM_FORM.handoverBlockers!({ quantity: 2 }, [l("ACTIVE"), l("ACTIVE")])).toEqual([]);
  });
});

describe("top-up form", () => {
  const lists = { OPERATORS: ["Hormuud"], DATA_BUNDLES: ["5 GB / 30 days"] };
  const base = { operator: "Hormuud", mode: "Bulk", recurring: "no" };
  it("bundle only for data; transaction ID only when successful; single means one number", () => {
    const r = parseServiceForm(TOPUP_FORM, base, [{ values: { phone: "+252 61 111 0000", type: "Airtime", bundle: "5 GB / 30 days", amount: "5", status: "SUCCESS", transactionId: "TX1" } }], lists);
    expect(r.errors).toEqual([]);
    expect(r.lines[0]).toMatchObject({ reference: "TX1", amount: 5, status: "SUCCESS" });
    expect(r.lines[0].data).not.toHaveProperty("bundle");
    expect(parseServiceForm(TOPUP_FORM, base, [{ values: { phone: "+252 61 111 0000", type: "Airtime", amount: "5", status: "FAILED" } }], lists).errors).toContain("Number 1: Why it failed is required.");
    const two = [1, 2].map((n) => ({ values: { phone: `+252 61 111 000${n}`, type: "Airtime", amount: "1" } }));
    expect(parseServiceForm(TOPUP_FORM, { ...base, mode: "Single" }, two, lists).errors[0]).toMatch(/Single top-up: enter one number/);
  });
  it("only successful, non-reversed top-ups are billed; recorded rows are locked", () => {
    const row = (status: string, extra = {}) => ({ data: { phone: "+252 61 111 0000", type: "Airtime" }, status, amount: 5, reference: "TX", reversalOfId: null, reversedBy: false, ...extra });
    const bill = TOPUP_FORM.billableLines!({ operator: "Hormuud" }, [row("SUCCESS"), row("FAILED"), row("PENDING"), row("SUCCESS", { reversedBy: true }), row("REVERSED", { reversalOfId: "x", amount: -5 })]);
    expect(bill).toEqual([{ description: "Top-up +252 61 111 0000 -- airtime (Hormuud, TX TX)", amount: 5 }]);
    expect(billableTopUp({ status: "SUCCESS", reversalOfId: null, reversedBy: true })).toBe(false);
    expect(TOPUP_FORM.handoverBlockers!({}, [row("PENDING"), row("FAILED")])).toEqual(["1 top-up(s) still pending -- record the result"]);
    const l = (status: string | null, extra = {}) => ({ kind: "TOPUP", status, reversalOfId: null, reversedBy: null, ...extra });
    expect([protectedLine(l("PENDING")), protectedLine(l("SUCCESS")), protectedLine(l("FAILED")), protectedLine(l(null, { reversalOfId: "x" }))]).toEqual([false, true, true, true]);
  });
});

describe("import / export shipment details", () => {
  it("export asks about dangerous goods; equipment and vehicle only when collecting / delivering", () => {
    const base = { originCity: "Hargeisa", departurePoint: "Berbera Port", mode: "SEA", destinationCountry: "UAE", cargoReadyDate: "2027-01-10", shipmentType: "Break-bulk", weightKg: "12000", commodity: "Livestock feed", shipper: "Acme", consignee: "Gulf Co", pickup: "no", exportDocs: "no" };
    const lists = { VEHICLE_TYPES: ["Heavy truck"] };
    const dg = parseServiceForm(EXPORT_FORM, { ...base, dangerousGoods: "yes" }, [], lists);
    expect(dg.errors).toContain("UN number is required.");
    const r = parseServiceForm(EXPORT_FORM, { ...base, dangerousGoods: "no", loadingEquipment: ["Crane"], freightBookedBy: "Portsimex" }, [], lists);
    expect(r.details).not.toHaveProperty("loadingEquipment");
    expect(r.details.freightBookedBy).toBe("Portsimex");
  });
});
