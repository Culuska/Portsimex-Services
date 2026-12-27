import type { ServiceForm } from "../types";

const YN = "yesno" as const;

// Export: cargo leaving Somalia. Sea and Air jobs follow the standard
// Seaport / Airport export procedure; the B/L / AWB, carrier and vessel or
// flight are recorded in the handling box on the job.
export const EXPORT_FORM: ServiceForm = {
  key: "EXPORT",
  code: "EXPORT",
  name: "Export",
  category: "LOGISTICS",
  jobPrefix: "EXP",
  slaDays: 14,
  description: "Cargo leaving Somalia: pickup, export documents, certificates, clearance and loading.",
  handlingProfile: "logistics-officer",
  sections: [
    {
      title: "Route",
      fields: [
        { key: "originCity", label: "Origin in Somalia (city / site)", type: "text", required: true },
        { key: "departurePoint", label: "Departure port / airport", type: "select", optionList: "ARRIVAL_POINTS", required: true },
        { key: "mode", label: "Transport mode", type: "select", options: ["SEA", "AIR", "ROAD"], labels: { SEA: "Sea", AIR: "Air", ROAD: "Road" }, required: true },
        { key: "destinationCountry", label: "Destination country", type: "text", required: true },
        { key: "destinationPoint", label: "Destination port / airport", type: "text", placeholder: "e.g. Jebel Ali, Dubai" },
        { key: "cargoReadyDate", label: "Cargo ready date", type: "date", required: true },
      ],
    },
    {
      title: "Cargo",
      fields: [
        { key: "shipmentType", label: "Shipment type", type: "select", options: ["FCL", "LCL", "Break-bulk", "Air cargo", "Vehicle", "Project cargo"], labels: { FCL: "FCL (full container)", LCL: "LCL (shared container)" }, required: true },
        { key: "containerCount", label: "Number of containers", type: "number", min: 1, required: true, showIf: { field: "shipmentType", equals: "FCL" } },
        { key: "containerSize", label: "Container size", type: "select", options: ["20ft", "40ft", "40ft HC", "Reefer 20ft", "Reefer 40ft", "Open top / flat rack"], required: true, showIf: { field: "shipmentType", equals: "FCL" } },
        { key: "packages", label: "Packages", type: "number", min: 0 },
        { key: "weightKg", label: "Gross weight (kg)", type: "number", min: 0, required: true },
        { key: "volumeCbm", label: "Volume (CBM)", type: "number", min: 0 },
        { key: "commodity", label: "Commodity description", type: "textarea", required: true, wide: true },
        { key: "cargoValue", label: "Cargo value", type: "number", min: 0, required: true },
        { key: "currency", label: "Currency", type: "select", options: ["USD", "EUR", "AED", "KES", "SOS"], required: true },
        { key: "incoterm", label: "Incoterm", type: "select", options: ["EXW", "FCA", "FOB", "CFR", "CIF", "CPT", "CIP", "DAP", "DPU", "DDP"] },
        { key: "shipper", label: "Shipper (in Somalia)", type: "text", required: true },
        { key: "consignee", label: "Consignee abroad", type: "text", required: true },
        { key: "consigneeAddress", label: "Consignee address", type: "textarea", wide: true },
        { key: "buyer", label: "Buyer (if not the consignee)", type: "text" },
        { key: "freightBookedBy", label: "Who books the freight", type: "select", options: ["Portsimex", "The customer", "The supplier / shipper"] },
        { key: "carrier", label: "Shipping line / airline", type: "text" },
      ],
    },
    {
      title: "Pickup",
      fields: [
        { key: "pickup", label: "Portsimex collects the cargo?", type: YN, required: true },
        { key: "pickupAddress", label: "Pickup address", type: "textarea", required: true, showIf: { field: "pickup", equals: "yes" }, wide: true },
        { key: "pickupDate", label: "Pickup date", type: "date", required: true, showIf: { field: "pickup", equals: "yes" } },
        { key: "pickupContact", label: "Contact at pickup (name, phone)", type: "text", showIf: { field: "pickup", equals: "yes" } },
        { key: "pickupVehicle", label: "Collection vehicle", type: "select", optionList: "VEHICLE_TYPES", showIf: { field: "pickup", equals: "yes" } },
        { key: "loadingEquipment", label: "Loading at pickup", type: "multiselect", options: ["Forklift", "Crane", "Labour"], showIf: { field: "pickup", equals: "yes" } },
      ],
    },
    {
      title: "Special handling",
      fields: [
        { key: "dangerousGoods", label: "Dangerous goods?", type: YN, required: true },
        { key: "unNumber", label: "UN number", type: "text", required: true, showIf: { field: "dangerousGoods", equals: "yes" }, placeholder: "UN1234" },
        { key: "dgClass", label: "Dangerous goods class", type: "select", options: ["1 Explosives", "2 Gases", "3 Flammable liquids", "4 Flammable solids", "5 Oxidizers", "6 Toxic", "7 Radioactive", "8 Corrosive", "9 Miscellaneous"], required: true, showIf: { field: "dangerousGoods", equals: "yes" } },
        { key: "dgNotes", label: "Safety data sheet / handling notes", type: "textarea", showIf: { field: "dangerousGoods", equals: "yes" }, wide: true },
      ],
    },
    {
      title: "Documents and certificates",
      fields: [
        {
          key: "certificates",
          label: "Certificates required",
          type: "multiselect",
          options: ["Certificate of origin", "Phytosanitary certificate", "Veterinary / health certificate", "Fumigation certificate", "Export permit / licence", "Halal certificate", "Inspection / quality certificate"],
        },
        { key: "otherCertificates", label: "Other certificates", type: "text" },
        { key: "exportDocs", label: "Portsimex prepares the export documents?", type: YN, required: true, hint: "Export declaration, invoice and packing list checks" },
        { key: "docNotes", label: "Notes on documents", type: "textarea", showIf: { field: "exportDocs", equals: "yes" }, wide: true },
      ],
    },
  ],
  stages: [
    { name: "Order received" },
    { name: "Pickup / cargo received" },
    { name: "Export documents and certificates", requiresDocuments: true },
    { name: "Export customs clearance" },
    { name: "Port / airport handling and loading" },
    { name: "Departure confirmed" },
  ],
  documents: [
    { name: "Commercial invoice", required: true },
    { name: "Packing list", required: true },
    { name: "Export declaration", required: true },
    { name: "Certificate of origin", required: false },
    { name: "Export permit / licence", required: false },
    { name: "Bill of lading / air waybill (issued)", required: true, isOutput: true },
  ],
  tasks: [
    { title: "Confirm cargo ready date and pickup with the shipper", dueOffsetDays: 1 },
    { title: "Obtain the required certificates", dueOffsetDays: 5 },
    { title: "Lodge the export declaration", dueOffsetDays: 7 },
  ],
  handoverChecks: [{ key: "loaded", label: "Cargo loaded and the B/L or AWB issued" }],
  validate: (d) => {
    const errors: string[] = [];
    if (d.mode === "AIR" && (d.shipmentType === "FCL" || d.shipmentType === "LCL")) errors.push("Air shipments can't be FCL or LCL -- choose Air cargo.");
    if (d.mode !== "AIR" && d.shipmentType === "Air cargo") errors.push("Air cargo needs transport mode Air.");
    return errors;
  },
};
