import type { ServiceForm } from "../types";

const YN = "yesno" as const;
const FUEL = ["Full", "3/4", "1/2", "1/4", "Empty"];
const n = (v: unknown) => (typeof v === "number" ? v : null);

// Car rental: the order says what the customer wants; one row per vehicle
// is filled in at handover (registration, driver, odometer and fuel out)
// and completed on return. Finance waits until every vehicle is back.
// A separate code from the older "Car Rental" catalog service, so this one
// starts switched off and the existing service is left as it is.
export const CAR_RENTAL_FORM: ServiceForm = {
  key: "CAR_RENTAL",
  code: "CAR_RENTAL_BOOKING",
  name: "Car Rental Booking",
  category: "VEHICLE",
  jobPrefix: "CAR",
  slaDays: 1,
  description: "Vehicle rental with or without driver: booking, handover, return, odometer and fuel.",
  handlingProfile: "fleet-officer",
  sections: [
    {
      title: "Vehicles",
      fields: [
        { key: "vehicleType", label: "Vehicle type", type: "select", optionList: "VEHICLE_TYPES", required: true },
        { key: "vehicles", label: "Number of vehicles", type: "number", min: 1, max: 50, required: true },
        { key: "driverOption", label: "Driver", type: "select", options: ["With driver", "Self-drive"], required: true },
        { key: "licenceNo", label: "Customer's driving licence number", type: "text", required: true, showIf: { field: "driverOption", equals: "Self-drive" }, hint: "Attach a copy of the licence to each vehicle row at handover." },
        { key: "licenceExpiry", label: "Licence expiry", type: "date", required: true, showIf: { field: "driverOption", equals: "Self-drive" } },
      ],
    },
    {
      title: "Dates and places",
      fields: [
        { key: "pickupAt", label: "Pickup date and time", type: "datetime", required: true },
        { key: "returnAt", label: "Return date and time", type: "datetime", required: true },
        { key: "pickupLocation", label: "Pickup location", type: "text", required: true },
        { key: "returnLocation", label: "Return location", type: "text", required: true },
        { key: "airportPickup", label: "Airport pickup", type: YN, required: true },
        { key: "flightNo", label: "Flight number", type: "text", required: true, showIf: { field: "airportPickup", equals: "yes" } },
        { key: "flightArrival", label: "Flight arrival", type: "datetime", required: true, showIf: { field: "airportPickup", equals: "yes" } },
        { key: "usageArea", label: "Usage area", type: "select", options: ["Within the city", "Outside the city", "Both"], required: true },
        { key: "destinations", label: "Destinations outside the city", type: "textarea", required: true, showIf: { field: "usageArea", in: ["Outside the city", "Both"] }, wide: true },
        { key: "passengers", label: "Number of passengers", type: "number", min: 0 },
        { key: "escort", label: "Security escort", type: YN, required: true },
        { key: "escortDetails", label: "Escort (guards / vehicles)", type: "text", required: true, showIf: { field: "escort", equals: "yes" } },
      ],
    },
  ],
  lines: {
    kind: "VEHICLE",
    title: "Vehicles handed over (fill in at handover, complete on return)",
    itemLabel: "Vehicle",
    referenceKey: "registration",
    statusKey: "returned",
    fileLabel: "Driving licence copy (self-drive)",
    fields: [
      { key: "registration", label: "Vehicle registration", type: "text", required: true },
      { key: "driverName", label: "Driver name", type: "text", required: true },
      { key: "driverPhone", label: "Driver phone", type: "phone", required: true },
      { key: "odometerOut", label: "Odometer at handover (km)", type: "number", min: 0, required: true },
      { key: "fuelOut", label: "Fuel at handover", type: "select", options: FUEL, required: true },
      { key: "returned", label: "Returned", type: YN },
      { key: "returnedAt", label: "Returned on", type: "datetime", required: true, showIf: { field: "returned", equals: "yes" } },
      { key: "odometerIn", label: "Odometer at return (km)", type: "number", min: 0, required: true, showIf: { field: "returned", equals: "yes" } },
      { key: "fuelIn", label: "Fuel at return", type: "select", options: FUEL, required: true, showIf: { field: "returned", equals: "yes" } },
      { key: "damage", label: "Damage or notes at return", type: "textarea", showIf: { field: "returned", equals: "yes" } },
    ],
  },
  stages: [{ name: "Booked" }, { name: "Handed over" }, { name: "On rent" }, { name: "Returned", requiresDocuments: true }],
  documents: [
    { name: "Rental agreement signed", required: true },
    { name: "Handover and return checklist", required: true, isOutput: true },
  ],
  tasks: [
    { title: "Reserve the vehicles", dueOffsetDays: 0 },
    { title: "Hand over and record odometer and fuel", dueOffsetDays: 0 },
  ],
  handoverChecks: [
    { key: "extras_charged", label: "Extensions, extra km, fuel and damage added as charges" },
    { key: "licence_checked", label: "Self-drive: driving licence copy checked (tick if with driver)" },
  ],
  validate: (d, lines) => {
    const errors: string[] = [];
    if (typeof d.pickupAt === "string" && typeof d.returnAt === "string" && d.returnAt <= d.pickupAt) errors.push("The return must be after the pickup.");
    if (d.driverOption === "Self-drive" && typeof d.licenceExpiry === "string" && typeof d.returnAt === "string" && d.licenceExpiry < d.returnAt.slice(0, 10)) errors.push("The driving licence expires before the rental ends.");
    if (typeof d.vehicles === "number" && lines.length > d.vehicles) errors.push(`${lines.length} vehicles entered but ${d.vehicles} ordered -- raise the number of vehicles first.`);
    const regs = lines.map((l) => l.reference).filter(Boolean);
    if (new Set(regs).size !== regs.length) errors.push("The same vehicle registration is entered twice.");
    lines.forEach((l, i) => {
      const out = n(l.data.odometerOut);
      const back = n(l.data.odometerIn);
      if (out !== null && back !== null && back < out) errors.push(`Vehicle ${i + 1}: the return odometer is lower than at handover.`);
    });
    return errors;
  },
  handoverBlockers: (d, lines) => {
    const out: string[] = [];
    if (typeof d.vehicles === "number" && lines.length < d.vehicles) out.push(`${lines.length} of ${d.vehicles} vehicles handed over`);
    const notBack = lines.filter((l) => l.status !== "yes").length;
    if (notBack) out.push(`${notBack} vehicle(s) not returned yet`);
    return out;
  },
};
