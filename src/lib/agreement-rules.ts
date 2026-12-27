// Customer agreements (rate cards) and quotation controls. Pure functions,
// unit tested; the server actions call these.

export const RATE_UNITS = ["per shipment", "per container", "per kg", "per tonne", "per CBM", "per trip", "per day", "per month", "per person", "per passport", "per vehicle", "per transaction", "per hour", "lump sum"];

export type RateLike = { status: string; effectiveFrom: Date; effectiveTo: Date | null };

const day = (d: Date) => d.toISOString().slice(0, 10);

/** An approved rate valid on that day. */
export function isRateActive(r: RateLike, at = new Date()): boolean {
  if (r.status !== "APPROVED") return false;
  const d = day(at);
  return day(r.effectiveFrom) <= d && (!r.effectiveTo || day(r.effectiveTo) >= d);
}

export type RateKey = { serviceId: string | null; description: string; unit: string; currency: string; effectiveFrom: Date; effectiveTo: Date | null };

/** Two rates for the same thing (service, description, unit, currency) whose dates overlap. */
export function ratesOverlap(a: RateKey, b: RateKey): boolean {
  if ((a.serviceId ?? "") !== (b.serviceId ?? "")) return false;
  if (a.description.trim().toLowerCase() !== b.description.trim().toLowerCase()) return false;
  if (a.unit !== b.unit || a.currency !== b.currency) return false;
  const aEnd = a.effectiveTo ? day(a.effectiveTo) : "9999-12-31";
  const bEnd = b.effectiveTo ? day(b.effectiveTo) : "9999-12-31";
  return day(a.effectiveFrom) <= bEnd && day(b.effectiveFrom) <= aEnd;
}

export function checkRate(r: { description: string; unit: string; currency: string; price: number; effectiveFrom: string; effectiveTo: string }): string | null {
  if (r.description.trim().length < 2) return "Describe what the rate is for.";
  if (!r.unit.trim()) return "Choose the unit (per shipment, per container ...).";
  if (!/^[A-Z]{3}$/.test(r.currency)) return "Currency is a 3-letter code, e.g. USD.";
  if (!(r.price >= 0) || r.price > 100_000_000) return "Enter the agreed price.";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(r.effectiveFrom)) return "Enter the date the rate starts.";
  if (r.effectiveTo && !/^\d{4}-\d{2}-\d{2}$/.test(r.effectiveTo)) return "The end date isn't a date.";
  if (r.effectiveTo && r.effectiveTo < r.effectiveFrom) return "The rate ends before it starts.";
  return null;
}

// ---------------------------------------------------------------------------
// Quotations
// ---------------------------------------------------------------------------

export type QuoteStatus = "DRAFT" | "SENT" | "ACCEPTED" | "REJECTED" | "EXPIRED";
export type QuoteMove = "send" | "accept" | "reject" | "expire";

const MOVES: Record<QuoteMove, { from: QuoteStatus[]; to: QuoteStatus }> = {
  send: { from: ["DRAFT"], to: "SENT" },
  accept: { from: ["DRAFT", "SENT"], to: "ACCEPTED" },
  reject: { from: ["DRAFT", "SENT"], to: "REJECTED" },
  expire: { from: ["DRAFT", "SENT"], to: "EXPIRED" },
};

export function quoteMove(move: QuoteMove, status: QuoteStatus): QuoteStatus | null {
  return MOVES[move].from.includes(status) ? MOVES[move].to : null;
}

/** Accepted quotations are locked: changes only through approved variations. */
export function quoteLocked(status: QuoteStatus): boolean {
  return status === "ACCEPTED";
}

export type PricedLine = { description: string; unitPrice: number; agreedPrice: number | null };

/** Lines priced below the customer's agreed rate (discounts needing Finance approval). */
export function discountedLines(lines: PricedLine[]): PricedLine[] {
  return lines.filter((l) => l.agreedPrice !== null && Math.round(l.unitPrice * 100) < Math.round(l.agreedPrice * 100));
}

/** Sending or accepting needs pricing approval when a line is below the agreed rate. */
export function pricingBlock(lines: PricedLine[], approved: boolean): string | null {
  if (approved) return null;
  const d = discountedLines(lines);
  if (d.length === 0) return null;
  return `${d.length} line${d.length === 1 ? " is" : "s are"} below the customer's agreed rate (${d.map((l) => l.description).join(", ")}) -- Finance has to approve the pricing first.`;
}

export type QuoteLine = { quantity: number; unitPrice: number; variationStatus: "PENDING" | "APPROVED" | "REJECTED" | null };

/** The quotation total: its own lines plus approved variations. */
export function quoteTotal(lines: QuoteLine[]): number {
  const cents = lines.filter((l) => l.variationStatus === null || l.variationStatus === "APPROVED").reduce((s, l) => s + Math.round(l.quantity * l.unitPrice * 100), 0);
  return cents / 100;
}
