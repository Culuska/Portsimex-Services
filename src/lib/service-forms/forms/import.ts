import type { ServiceForm } from "../types";

const YN = "yesno" as const;

// Import: cargo coming into Somalia. Sea and Air jobs follow the standard
// Seaport / Airport procedure, and the handling box on the job holds the
// AWB / B/L, carrier, flight or vessel and container numbers -- they are
// not asked again here.
export const IMPORT_FORM: ServiceForm = {
  key: "IMPORT",
  code: "IMPORT",
  name: "Import",
  category: "LOGISTICS",
  jobPrefix: "IMP",
  slaDays: 21,
  description: "Cargo coming into Somalia by sea, air or road: clearance, handling and delivery.",
  handlingProfile: "logistics-officer",
  sections: [
    {
      title: "Route",
      fields: [
        { key: "originCountry", label: "Origin country", type: "text", required: true },
        { key: "originPoint", label: "Origin port / airport", type: "text", placeholder: "e.g. Jebel Ali, Dubai" },
        { key: "mode", label: "Transport mode", type: "select", options: ["SEA", "AIR", "ROAD"], labels: { SEA: "Sea", AIR: "Air", ROAD: "Road" }, required: true },
        { key: "arrivalPoint", label: "Arrival point in Somalia", type: "select", optionList: "ARRIVAL_POINTS", required: true },
        { key: "destination", label: "Final destination", type: "text", placeholder: "City / site the cargo goes to" },
        { key: "cargoReadyDate", label: "Cargo ready date", type: "date" },
        { key: "eta", label: "Expected arrival (ETA)", type: "date" },
      ],
    },
    {
      title: "Cargo",
      fields: [
        {
          key: "shipmentType",
          label: "Shipment type",
          type: "select",
          options: ["FCL", "LCL", "Break-bulk", "Air cargo", "Vehicle", "Project cargo"],
          labels: { FCL: "FCL (full container)", LCL: "LCL (shared container)" },
          required: true,
        },
        { key: "containerCount", label: "Number of containers", type: "number", min: 1, required: true, showIf: { field: "shipmentType", equals: "FCL" } },
        { key: "containerSize", label: "Container size", type: "select", options: ["20ft", "40ft", "40ft HC", "Reefer 20ft", "Reefer 40ft", "Open top / flat rack"], required: true, showIf: { field: "shipmentType", equals: "FCL" } },
        { key: "vehicleDetails", label: "Vehicle(s): make, model, chassis no.", type: "textarea", required: true, showIf: { field: "shipmentType", equals: "Vehicle" }, wide: true },
        { key: "packages", label: "Packages", type: "number", min: 0 },
        { key: "weightKg", label: "Gross weight (kg)", type: "number", min: 0, required: true },
        { key: "volumeCbm", label: "Volume (CBM)", type: "number", min: 0 },
        { key: "commodity", label: "Commodity description", type: "textarea", required: true, wide: true },
        { key: "hsCode", label: "HS code", type: "text", placeholder: "e.g. 8502.13" },
        { key: "cargoValue", label: "Cargo value", type: "number", min: 0, required: true },
        { key: "currency", label: "Currency", type: "select", options: ["USD", "EUR", "AED", "KES", "SOS"], required: true },
        { key: "incoterm", label: "Incoterm", type: "select", options: ["EXW", "FCA", "FOB", "CFR", "CIF", "CPT", "CIP", "DAP", "DPU", "DDP"] },
        { key: "consignee", label: "Consignee", type: "text", required: true, hint: "Who receives the cargo in Somalia" },
        { key: "shipper", label: "Shipper / supplier abroad", type: "text" },
        { key: "buyer", label: "Buyer (if not the consignee)", type: "text" },
        { key: "freightBookedBy", label: "Who books the freight", type: "select", options: ["Portsimex", "The customer", "The supplier / shipper"] },
        { key: "carrier", label: "Shipping line / airline", type: "text" },
      ],
    },
    {
      title: "Special handling",
      fields: [
        { key: "dangerousGoods", label: "Dangerous goods?", type: YN, required: true },
        { key: "unNumber", label: "UN number", type: "text", required: true, showIf: { field: "dangerousGoods", equals: "yes" }, placeholder: "UN1234" },
        { key: "dgClass", label: "Dangerous goods class", type: "select", options: ["1 Explosives", "2 Gases", "3 Flammable liquids", "4 Flammable solids", "5 Oxidizers", "6 Toxic", "7 Radioactive", "8 Corrosive", "9 Miscellaneous"], required: true, showIf: { field: "dangerousGoods", equals: "yes" } },
        { key: "dgNotes", label: "Safety data sheet / handling notes", type: "textarea", showIf: { field: "dangerousGoods", equals: "yes" }, wide: true },
        { key: "temperatureControl", label: "Temperature control?", type: YN, required: true },
        { key: "temperatureRange", label: "Temperature range", type: "text", required: true, showIf: { field: "temperatureControl", equals: "yes" }, placeholder: "e.g. 2–8 °C" },
      ],
    },
    {
      title: "Services needed",
      fields: [
        { key: "customsClearance", label: "Customs clearance", type: YN, required: true },
        { key: "dutyExemption", label: "Duty / tax exemption", type: YN, required: true, hint: "Yes opens a linked exemption file (…-EX)" },
        { key: "inlandDelivery", label: "Inland delivery", type: YN, required: true },
        { key: "deliveryAddress", label: "Delivery address", type: "textarea", required: true, showIf: { field: "inlandDelivery", equals: "yes" }, wide: true },
        { key: "offloadingEquipment", label: "Offloading at delivery", type: "multiselect", options: ["Forklift", "Crane", "Labour"], showIf: { field: "inlandDelivery", equals: "yes" } },
        { key: "deliveryVehicle", label: "Delivery vehicle", type: "select", optionList: "VEHICLE_TYPES", showIf: { field: "inlandDelivery", equals: "yes" } },
        { key: "warehousing", label: "Warehousing", type: YN, required: true },
        { key: "storageDays", label: "Storage days (estimate)", type: "number", min: 1, showIf: { field: "warehousing", equals: "yes" } },
        { key: "insurance", label: "Cargo insurance", type: YN, required: true },
        { key: "insuredValue", label: "Insured value", type: "number", min: 0, required: true, showIf: { field: "insurance", equals: "yes" } },
      ],
    },
  ],
  stages: [
    { name: "Order received" },
    { name: "Document collection", requiresDocuments: true },
    { name: "Customs clearance" },
    { name: "Port / airport handling" },
    { name: "Inland delivery" },
    { name: "Proof of delivery" },
  ],
  documents: [
    { name: "Commercial invoice", required: true },
    { name: "Packing list", required: true },
    { name: "Bill of lading / air waybill", required: true },
    { name: "Certificate of origin", required: false },
    { name: "Safety data sheet (dangerous goods)", required: false },
    { name: "Proof of delivery (POD)", required: true, isOutput: true },
  ],
  tasks: [
    { title: "Collect shipping documents from the customer", dueOffsetDays: 2 },
    { title: "Lodge the customs declaration", dueOffsetDays: 7 },
    { title: "Arrange release and delivery", dueOffsetDays: 14 },
  ],
  handoverChecks: [{ key: "delivered", label: "Cargo delivered and the signed POD uploaded" }],
  validate: (d) => {
    const errors: string[] = [];
    if (d.mode === "AIR" && (d.shipmentType === "FCL" || d.shipmentType === "LCL")) errors.push("Air shipments can't be FCL or LCL -- choose Air cargo.");
    if (d.mode !== "AIR" && d.shipmentType === "Air cargo") errors.push("Air cargo needs transport mode Air.");
    return errors;
  },
};
