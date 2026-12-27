// Import or Export: fixed by the job's service (which never changes after
// the job opens), so an import never shows on the Export page or the other
// way round. Pure module, unit tested.

export type Direction = "IMPORT" | "EXPORT";

export const DIRECTION_SERVICES: Record<Direction, string[]> = {
  // Customs clearance in Somalia is for goods arriving.
  IMPORT: ["IMPORT", "IMPORT_LOGISTICS", "FREIGHT_FORWARDING", "IMPORT_TRANSPORT", "CUSTOMS_CLEARANCE"],
  EXPORT: ["EXPORT", "EXPORT_LOGISTICS", "EXPORT_TRANSPORT"],
};

export function directionOf(serviceCode: string): Direction | null {
  if (DIRECTION_SERVICES.IMPORT.includes(serviceCode)) return "IMPORT";
  if (DIRECTION_SERVICES.EXPORT.includes(serviceCode)) return "EXPORT";
  return null;
}

/** Where a shipment comes from and goes to, from its order details. */
export function routeOf(direction: Direction, d: Record<string, unknown>): string {
  const s = (k: string) => (typeof d[k] === "string" && d[k] ? String(d[k]) : null);
  const from = direction === "IMPORT" ? (s("originPoint") ?? s("originCountry") ?? s("origin")) : (s("departurePoint") ?? s("originCity") ?? s("origin"));
  const to = direction === "IMPORT" ? (s("arrivalPoint") ?? s("destination")) : (s("destinationPoint") ?? s("destinationCountry") ?? s("destination"));
  return from || to ? `${from ?? "?"} → ${to ?? "?"}` : "—";
}

/** The key date: expected arrival for imports, cargo ready date for exports. */
export function keyDateOf(direction: Direction, d: Record<string, unknown>): string | null {
  const v = direction === "IMPORT" ? (d.eta ?? d.etaDate) : (d.cargoReadyDate ?? d.pickupDate);
  return typeof v === "string" && /^\d{4}-\d{2}-\d{2}/.test(v) ? v.slice(0, 10) : null;
}

/** Dangerous goods declared and not yet reviewed by a manager. */
export function dgPending(d: Record<string, unknown>): boolean {
  return d.dangerousGoods === "yes" && !d.dgReviewedAt;
}
