import { describe, expect, it } from "vitest";
import { bookingMove, clash, dayGrid, notBookable, orderMoment, periodsOverlap, vehicleWarnings } from "./fleet-rules";

const d = (s: string) => new Date(`${s}:00Z`);

describe("fleet bookings", () => {
  it("never double-books overlapping periods; back-to-back is fine", () => {
    expect(periodsOverlap(d("2027-01-10T09:00"), d("2027-01-15T09:00"), d("2027-01-14T09:00"), d("2027-01-20T09:00"))).toBe(true);
    expect(periodsOverlap(d("2027-01-10T09:00"), d("2027-01-15T09:00"), d("2027-01-15T09:00"), d("2027-01-20T09:00"))).toBe(false);
    const bookings = [
      { startsAt: d("2027-01-10T09:00"), endsAt: d("2027-01-15T09:00"), status: "BOOKED" },
      { startsAt: d("2027-01-20T09:00"), endsAt: d("2027-01-22T09:00"), status: "CANCELLED" },
    ];
    expect(clash(bookings, d("2027-01-12T09:00"), d("2027-01-13T09:00"))).toBe(bookings[0]);
    expect(clash(bookings, d("2027-01-21T09:00"), d("2027-01-21T18:00"))).toBeNull(); // cancelled one doesn't count
  });
  it("booked -> out -> returned; cancelled only before hand-over", () => {
    expect(bookingMove("return", "BOOKED")).toBeNull();
    expect(bookingMove("handOut", "BOOKED")).toBe("OUT");
    expect(bookingMove("return", "OUT")).toBe("RETURNED");
    expect(bookingMove("cancel", "OUT")).toBeNull();
  });
  it("reads order times; checks bookable and warnings", () => {
    expect(orderMoment("2027-01-10T09:00")?.toISOString()).toBe("2027-01-10T09:00:00.000Z");
    expect(orderMoment("soon")).toBeNull();
    const v = { active: true, insuranceExpiry: d("2027-01-12T00:00"), serviceDue: null };
    expect(notBookable(v, d("2027-01-15T09:00"))).toMatch(/insurance expires/);
    expect(notBookable({ ...v, active: false }, d("2027-01-11T09:00"))).toMatch(/out of service/);
    expect(notBookable(v, d("2027-01-11T09:00"))).toBeNull();
    expect(vehicleWarnings({ active: true, insuranceExpiry: d("2027-01-20T00:00"), serviceDue: d("2027-01-01T00:00") }, d("2027-01-05T00:00"))).toEqual(["Insurance expires within 30 days", "Service overdue"]);
  });
  it("marks booked days on the grid", () => {
    const g = dayGrid([{ startsAt: d("2027-01-02T09:00"), endsAt: d("2027-01-03T09:00"), status: "OUT" }], d("2027-01-01T00:00"), 4);
    expect(g.map((x) => !!x)).toEqual([false, true, true, false]);
  });
});
