// The nine service-specific order forms, by form key.
import type { FormKey, ServiceForm } from "./types";
import { IMPORT_FORM } from "./forms/import";
import { EXPORT_FORM } from "./forms/export";
import { MEV_FORM } from "./forms/mev";
import { IMMIGRATION_FORM } from "./forms/immigration";
import { EXPEDITION_FORM } from "./forms/expedition";
import { TRANSPORT_FORM } from "./forms/transport";
import { CAR_RENTAL_FORM } from "./forms/car-rental";
import { SIM_FORM } from "./forms/sim";
import { TOPUP_FORM } from "./forms/topup";

export const SERVICE_FORMS: Partial<Record<FormKey, ServiceForm>> = {
  IMPORT: IMPORT_FORM,
  EXPORT: EXPORT_FORM,
  MEV: MEV_FORM,
  IMMIGRATION: IMMIGRATION_FORM,
  EXPEDITION: EXPEDITION_FORM,
  TRANSPORT: TRANSPORT_FORM,
  CAR_RENTAL: CAR_RENTAL_FORM,
  SIM: SIM_FORM,
  TOPUP: TOPUP_FORM,
};

export function serviceForm(formKey: string | null | undefined): ServiceForm | null {
  return formKey ? (SERVICE_FORMS[formKey as FormKey] ?? null) : null;
}

/** Editable dropdown lists the forms use, with their starting values. */
export const OPTION_LISTS: Record<string, { label: string; defaults: string[] }> = {
  ARRIVAL_POINTS: { label: "Arrival points", defaults: ["Mogadishu Port", "Aden Adde Airport (Mogadishu)", "Berbera Port", "Bosaso Port", "Kismayo Port", "Road border (Kenya)", "Road border (Ethiopia)"] },
  OPERATORS: { label: "Mobile operators", defaults: ["Hormuud", "Somtel", "Golis", "Telesom", "Amtel"] },
  DATA_BUNDLES: { label: "Data bundles", defaults: ["1 GB / 7 days", "5 GB / 30 days", "10 GB / 30 days", "Unlimited / 30 days"] },
  VEHICLE_TYPES: { label: "Vehicle types", defaults: ["Saloon car", "SUV / 4x4", "Land Cruiser (soft skin)", "Armoured B6 vehicle", "Minibus", "Pickup", "Lowbed", "Heavy truck", "Normal truck", "Van"] },
  VISA_VALIDITY: { label: "Visa validity", defaults: ["3 months", "6 months", "1 year"] },
  DURATIONS: { label: "Durations requested", defaults: ["1 month", "3 months", "6 months", "1 year", "2 years"] },
};

export type { FormKey, ServiceForm } from "./types";
