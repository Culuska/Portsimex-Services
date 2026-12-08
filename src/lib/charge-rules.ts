// Standard charges (airport, seaport, freight, transport, customs ...) and
// how each is priced to the customer. Pure module so it can be tested.

export const CHARGE_GROUPS = ["AIRPORT", "SEAPORT", "FREIGHT", "TRANSPORT", "CUSTOMS", "DOCUMENTATION", "OTHER"] as const;
export type ChargeGroup = (typeof CHARGE_GROUPS)[number];

export const CHARGE_GROUP_LABELS: Record<ChargeGroup, string> = {
  AIRPORT: "Airport (ARIMAS)",
  SEAPORT: "Seaport (ALPERAK)",
  FREIGHT: "Freight",
  TRANSPORT: "Transport",
  CUSTOMS: "Customs & government",
  DOCUMENTATION: "Documentation",
  OTHER: "Other",
};

export const DEFAULT_PROVIDERS = {
  ARIMAS: { name: "ARIMAS", service: "Airport cargo handling" },
  ALPERAK: { name: "ALPERAK", service: "Seaport cargo handling" },
} as const;

export type ChargeSeed = { code: string; name: string; group: ChargeGroup; provider?: keyof typeof DEFAULT_PROVIDERS; markupPercent?: number };

// Starting list -- every price and provider can be changed in Settings ->
// Charges & prices. Government duties are re-charged at cost (no markup).
export const DEFAULT_CHARGES: ChargeSeed[] = [
  { code: "AIR_HANDLING", name: "Airport cargo handling", group: "AIRPORT", provider: "ARIMAS", markupPercent: 10 },
  { code: "AIR_STORAGE", name: "Airport warehouse storage", group: "AIRPORT", provider: "ARIMAS", markupPercent: 10 },
  { code: "AIR_RELEASE", name: "Airline release / AWB fee", group: "AIRPORT", markupPercent: 10 },
  { code: "SEA_HANDLING", name: "Port terminal handling (THC)", group: "SEAPORT", provider: "ALPERAK", markupPercent: 10 },
  { code: "SEA_STORAGE", name: "Port storage", group: "SEAPORT", provider: "ALPERAK", markupPercent: 10 },
  { code: "SEA_DO", name: "Delivery order (shipping line)", group: "SEAPORT", markupPercent: 10 },
  { code: "FRT_AIR", name: "Air freight", group: "FREIGHT", markupPercent: 10 },
  { code: "FRT_SEA", name: "Sea freight", group: "FREIGHT", markupPercent: 10 },
  { code: "TRN_TRUCK", name: "Trucking to destination", group: "TRANSPORT", markupPercent: 10 },
  { code: "TRN_LABOUR", name: "Loading / offloading labour", group: "TRANSPORT", markupPercent: 10 },
  { code: "CUS_DUTY", name: "Customs duty & taxes", group: "CUSTOMS" },
  { code: "CUS_DECL", name: "Customs declaration fee", group: "CUSTOMS", markupPercent: 10 },
  { code: "DOC_FEE", name: "Documentation fee", group: "DOCUMENTATION", markupPercent: 10 },
];

/**
 * How a charge is billed for a given cost: a fixed customer price wins,
 * then a markup %, otherwise the cost is re-charged as it is.
 */
export function chargePricing(cost: number, rule: { markupPercent: number | null; fixedPrice: number | null }): { billingType: "BILLABLE" | "BILLABLE_WITH_MARKUP"; markup: number; price: number } {
  const round = (n: number) => Math.round(n * 100) / 100;
  if (rule.fixedPrice !== null && rule.fixedPrice > cost) {
    const markup = round(rule.fixedPrice - cost);
    return { billingType: "BILLABLE_WITH_MARKUP", markup, price: round(cost + markup) };
  }
  if (rule.markupPercent !== null && rule.markupPercent > 0) {
    const markup = round((cost * rule.markupPercent) / 100);
    if (markup > 0) return { billingType: "BILLABLE_WITH_MARKUP", markup, price: round(cost + markup) };
  }
  return { billingType: "BILLABLE", markup: 0, price: round(cost) };
}

/** Which charge groups to offer first on a job, by its route. */
export function chargeGroupsFor(mode: "AIR" | "SEA" | null, freight: boolean): ChargeGroup[] {
  if (!freight) return ["TRANSPORT", "CUSTOMS", "DOCUMENTATION", "OTHER"];
  if (mode === "AIR") return ["AIRPORT", "FREIGHT", "CUSTOMS", "TRANSPORT", "DOCUMENTATION"];
  if (mode === "SEA") return ["SEAPORT", "FREIGHT", "CUSTOMS", "TRANSPORT", "DOCUMENTATION"];
  return ["AIRPORT", "SEAPORT", "FREIGHT", "CUSTOMS", "TRANSPORT", "DOCUMENTATION"];
}
