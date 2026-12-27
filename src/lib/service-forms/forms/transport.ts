import type { ServiceForm } from "../types";

const YN = "yesno" as const;
const NON_CONTAINER = ["General cargo", "Heavy equipment", "Vehicles", "Perishable", "Dangerous goods"];

// Inland transport: trucking between two addresses inside Somalia. Truck
// plates, drivers and phones are recorded as rows when the trucks are
// dispatched; Finance waits until every truck ordered is recorded.
export const TRANSPORT_FORM: ServiceForm = {
  key: "TRANSPORT",
  code: "INLAND_TRANSPORT",
  name: "Inland Transport",
  category: "TRANSPORT",
  jobPrefix: "TRP",
  slaDays: 3,
  description: "Trucking inside Somalia: pickup, loading equipment, labour, escort and delivery.",
  handlingProfile: "fleet-officer",
  sections: [
    {
      title: "Trip",
      fields: [
        { key: "pickupAddress", label: "Pickup address", type: "textarea", required: true },
        { key: "deliveryAddress", label: "Delivery address", type: "textarea", required: true },
        { key: "pickupAt", label: "Pickup date and time", type: "datetime", required: true },
        { key: "tripType", label: "Trip type", type: "select", options: ["One way", "Return trip", "Multiple drops"], required: true },
        { key: "drops", label: "Drop-off points (in order)", type: "textarea", required: true, showIf: { field: "tripType", equals: "Multiple drops" }, wide: true },
      ],
    },
    {
      title: "Cargo",
      fields: [
        { key: "cargoType", label: "Cargo type", type: "select", options: ["Container", ...NON_CONTAINER], required: true },
        { key: "containerSize", label: "Container size", type: "select", options: ["20ft", "40ft", "40ft HC", "Reefer"], required: true, showIf: { field: "cargoType", equals: "Container" } },
        { key: "containerCount", label: "Number of containers", type: "number", min: 1, required: true, showIf: { field: "cargoType", equals: "Container" } },
        { key: "dimensions", label: "Dimensions (L × W × H, m)", type: "text", showIf: { field: "cargoType", in: NON_CONTAINER } },
        { key: "weightKg", label: "Total weight (kg)", type: "number", min: 0, required: true },
        { key: "quantity", label: "Quantity (pieces / pallets)", type: "number", min: 0 },
        { key: "cargoNotes", label: "Cargo description", type: "textarea", wide: true },
      ],
    },
    {
      title: "Trucks, equipment and people",
      fields: [
        { key: "preferredVehicle", label: "Preferred vehicle", type: "select", optionList: "VEHICLE_TYPES" },
        { key: "trucks", label: "Number of trucks", type: "number", min: 1, max: 50, required: true },
        { key: "crane", label: "Crane needed", type: YN, required: true },
        { key: "craneCapacity", label: "Crane capacity (tonnes)", type: "number", min: 1, required: true, showIf: { field: "crane", equals: "yes" } },
        { key: "forklift", label: "Forklift needed", type: YN, required: true },
        { key: "forkliftCapacity", label: "Forklift capacity (tonnes)", type: "number", min: 1, required: true, showIf: { field: "forklift", equals: "yes" } },
        { key: "labour", label: "Loading labour needed", type: YN, required: true },
        { key: "labourers", label: "Number of labourers", type: "number", min: 1, required: true, showIf: { field: "labour", equals: "yes" } },
        { key: "escort", label: "Security escort", type: YN, required: true },
        { key: "escortDetails", label: "Escort (guards / vehicles)", type: "text", required: true, showIf: { field: "escort", equals: "yes" } },
      ],
    },
  ],
  lines: {
    kind: "VEHICLE",
    title: "Trucks dispatched (fill in when the trucks are assigned)",
    itemLabel: "Truck",
    referenceKey: "plate",
    fields: [
      { key: "plate", label: "Truck plate", type: "text", required: true },
      { key: "vehicleType", label: "Vehicle type", type: "select", optionList: "VEHICLE_TYPES" },
      { key: "driverName", label: "Driver name", type: "text", required: true },
      { key: "driverPhone", label: "Driver phone", type: "phone", required: true },
    ],
  },
  stages: [{ name: "Trucks booked" }, { name: "Loading" }, { name: "In transit" }, { name: "Delivered", requiresDocuments: true }],
  documents: [
    { name: "Waybill / delivery note", required: true },
    { name: "Signed proof of delivery (POD)", required: true, isOutput: true },
  ],
  tasks: [
    { title: "Assign trucks and drivers", dueOffsetDays: 0 },
    { title: "Confirm delivery with the receiver", dueOffsetDays: 2 },
  ],
  handoverChecks: [{ key: "pod_signed", label: "Receiver signed the delivery note" }],
  validate: (d, lines) => {
    const errors: string[] = [];
    if (typeof d.trucks === "number" && lines.length > d.trucks) errors.push(`${lines.length} trucks entered but ${d.trucks} ordered -- raise the number of trucks first.`);
    const plates = lines.map((l) => l.reference).filter(Boolean);
    if (new Set(plates).size !== plates.length) errors.push("The same truck plate is entered twice.");
    return errors;
  },
  handoverBlockers: (d, lines) => (typeof d.trucks === "number" && lines.length < d.trucks ? [`${lines.length} of ${d.trucks} trucks recorded (plate, driver and phone)`] : []),
};
