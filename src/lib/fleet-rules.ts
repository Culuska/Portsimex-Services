// Car rental fleet rules: overlapping bookings, booking steps, what makes a
// vehicle bookable, and the warnings shown on the fleet page. Pure, tested.

export type BookingStatus = "BOOKED" | "OUT" | "RETURNED" | "CANCELLED";
export const ACTIVE_BOOKING: BookingStatus[] = ["BOOKED", "OUT"];

/** Two periods overlap (touching ends -- one returned as the next starts -- don't). */
export function periodsOverlap(aStart: Date, aEnd: Date, bStart: Date, bEnd: Date): boolean {
  return aStart.getTime() < bEnd.getTime() && bStart.getTime() < aEnd.getTime();
}

/** A booking that clashes with the period, if any. */
export function clash<T extends { startsAt: Date; endsAt: Date; status: string }>(bookings: T[], start: Date, end: Date): T | null {
  return bookings.find((b) => (ACTIVE_BOOKING as string[]).includes(b.status) && periodsOverlap(b.startsAt, b.endsAt, start, end)) ?? null;
}

export type BookingStep = "handOut" | "return" | "cancel";
const FROM: Record<BookingStep, BookingStatus[]> = { handOut: ["BOOKED"], return: ["OUT"], cancel: ["BOOKED"] };
const TO: Record<BookingStep, BookingStatus> = { handOut: "OUT", return: "RETURNED", cancel: "CANCELLED" };
export function bookingMove(step: BookingStep, status: BookingStatus): BookingStatus | null {
  return FROM[step].includes(status) ? TO[step] : null;
}

/** "2027-01-10T09:00" (as entered on the order) as a moment. */
export function orderMoment(v: unknown): Date | null {
  if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(v)) return null;
  const d = new Date(`${v.slice(0, 16)}:00Z`);
  return Number.isNaN(d.getTime()) ? null : d;
}

export type VehicleLike = { active: boolean; insuranceExpiry: Date | null; serviceDue: Date | null };

/** Why the vehicle can't be booked for a rental ending then, or null. */
export function notBookable(v: VehicleLike, end: Date): string | null {
  if (!v.active) return "This vehicle is out of service.";
  if (v.insuranceExpiry && v.insuranceExpiry.getTime() < end.getTime()) return "Its insurance expires before the rental ends -- renew it first.";
  return null;
}

const DAY = 86_400_000;
/** Warnings: insurance or service due within 30 days, or already past. */
export function vehicleWarnings(v: VehicleLike, today = new Date()): string[] {
  const out: string[] = [];
  const t = today.getTime();
  if (v.insuranceExpiry) {
    if (v.insuranceExpiry.getTime() < t) out.push("Insurance expired");
    else if (v.insuranceExpiry.getTime() < t + 30 * DAY) out.push("Insurance expires within 30 days");
  }
  if (v.serviceDue) {
    if (v.serviceDue.getTime() < t) out.push("Service overdue");
    else if (v.serviceDue.getTime() < t + 30 * DAY) out.push("Service due within 30 days");
  }
  return out;
}

/** For each of `days` days from `from` (UTC midnight): the booking on that day, if any. */
export function dayGrid<T extends { startsAt: Date; endsAt: Date; status: string }>(bookings: T[], from: Date, days: number): (T | null)[] {
  const start = Date.UTC(from.getUTCFullYear(), from.getUTCMonth(), from.getUTCDate());
  return Array.from({ length: days }, (_, i) => {
    const d0 = new Date(start + i * DAY);
    const d1 = new Date(start + (i + 1) * DAY);
    return clash(bookings, d0, d1);
  });
}
