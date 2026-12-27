import type { ServiceForm } from "../types";

const YN = "yesno" as const;

// Expedition: travel and life support for a mission team. The staff
// breakdown must add up to the team size, and a passenger list (if given)
// must match it.
export const EXPEDITION_FORM: ServiceForm = {
  key: "EXPEDITION",
  code: "EXPEDITION",
  name: "Expedition Service",
  category: "OTHER",
  jobPrefix: "EXPD",
  slaDays: null,
  description: "Mission support: pickup, accommodation, transport, meals, security, interpreters and domestic flights.",
  handlingProfile: "operations-manager",
  sections: [
    {
      title: "Mission",
      fields: [
        { key: "people", label: "Number of people", type: "number", min: 1, max: 500, required: true },
        { key: "internationalStaff", label: "International staff", type: "number", min: 0, required: true },
        { key: "nationalStaff", label: "National staff", type: "number", min: 0, required: true },
        { key: "destinations", label: "Destinations", type: "textarea", required: true, placeholder: "e.g. Mogadishu → Baidoa → Kismayo", wide: true },
        { key: "startDate", label: "Start date", type: "date", required: true },
        { key: "endDate", label: "End date", type: "date", required: true },
        { key: "purpose", label: "Mission purpose", type: "textarea", required: true, wide: true },
        { key: "teamLeader", label: "Team leader", type: "text", required: true },
        { key: "teamLeaderPhone", label: "Team leader phone", type: "phone" },
      ],
    },
    {
      title: "Services",
      fields: [
        { key: "airportPickup", label: "Airport pickup", type: YN, required: true },
        { key: "arrivalFlight", label: "Arrival flight and time", type: "text", required: true, showIf: { field: "airportPickup", equals: "yes" } },
        { key: "accommodation", label: "Accommodation", type: YN, required: true },
        { key: "accommodationNotes", label: "Rooms, nights and standard", type: "text", required: true, showIf: { field: "accommodation", equals: "yes" } },
        { key: "groundTransport", label: "Ground transport", type: YN, required: true },
        { key: "vehicles", label: "Number of vehicles", type: "number", min: 1, required: true, showIf: { field: "groundTransport", equals: "yes" } },
        { key: "vehicleType", label: "Vehicle type", type: "select", optionList: "VEHICLE_TYPES", showIf: { field: "groundTransport", equals: "yes" } },
        { key: "meals", label: "Meals and life support", type: YN, required: true },
        { key: "mealNotes", label: "Meal / life support details", type: "text", showIf: { field: "meals", equals: "yes" } },
        { key: "security", label: "Security escort", type: YN, required: true },
        { key: "escortSize", label: "Escort size (guards / vehicles)", type: "text", required: true, showIf: { field: "security", equals: "yes" } },
        { key: "interpreter", label: "Interpreter", type: YN, required: true },
        { key: "languages", label: "Languages", type: "text", required: true, showIf: { field: "interpreter", equals: "yes" } },
        { key: "domesticFlights", label: "Domestic flights", type: YN, required: true },
        { key: "flightRoutes", label: "Routes and dates", type: "textarea", required: true, showIf: { field: "domesticFlights", equals: "yes" }, wide: true },
        { key: "equipment", label: "Equipment and supplies", type: "textarea", wide: true },
      ],
    },
  ],
  lines: {
    kind: "PASSENGER",
    title: "Passenger list (optional now, complete before travel)",
    itemLabel: "Passenger",
    referenceKey: "idNo",
    fields: [
      { key: "fullName", label: "Full name", type: "text", required: true },
      { key: "staffType", label: "Staff", type: "select", options: ["International", "National"], required: true },
      { key: "nationality", label: "Nationality", type: "text" },
      { key: "idNo", label: "Passport / ID no.", type: "text" },
      { key: "role", label: "Role", type: "text" },
    ],
  },
  stages: [{ name: "Plan confirmed" }, { name: "Bookings made" }, { name: "Mission under way" }, { name: "Mission completed" }],
  documents: [
    { name: "Mission plan / itinerary", required: true },
    { name: "Mission completion report", required: true, isOutput: true },
  ],
  tasks: [
    { title: "Confirm itinerary and bookings with the team leader", dueOffsetDays: 1 },
    { title: "Brief drivers, escort and interpreter", dueOffsetDays: 2 },
  ],
  handoverChecks: [{ key: "mission_signed", label: "Team leader signed the completion report" }],
  validate: (d, lines) => {
    const errors: string[] = [];
    const total = Number(d.people);
    const split = Number(d.internationalStaff ?? 0) + Number(d.nationalStaff ?? 0);
    if (split !== total) errors.push(`International (${d.internationalStaff ?? 0}) + national (${d.nationalStaff ?? 0}) staff must equal the number of people (${total}).`);
    if (typeof d.startDate === "string" && typeof d.endDate === "string" && d.endDate < d.startDate) errors.push("The end date is before the start date.");
    if (lines.length > 0) {
      if (lines.length !== total) errors.push(`The passenger list has ${lines.length} people; the mission has ${total}.`);
      const intl = lines.filter((l) => l.data.staffType === "International").length;
      if (lines.length === total && intl !== Number(d.internationalStaff)) errors.push(`The passenger list has ${intl} international staff; the breakdown says ${d.internationalStaff}.`);
    }
    return errors;
  },
  handoverBlockers: (d, lines) => (lines.length > 0 && lines.length !== Number(d.people) ? [`Passenger list has ${lines.length} of ${d.people} people`] : []),
};
