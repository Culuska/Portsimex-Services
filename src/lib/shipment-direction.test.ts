import { describe, expect, it } from "vitest";
import { dgPending, directionOf, keyDateOf, routeOf } from "./shipment-direction";

describe("import / export direction", () => {
  it("is fixed by the service and never both", () => {
    expect(directionOf("IMPORT")).toBe("IMPORT");
    expect(directionOf("CUSTOMS_CLEARANCE")).toBe("IMPORT");
    expect(directionOf("EXPORT_TRANSPORT")).toBe("EXPORT");
    expect(directionOf("MEV")).toBeNull();
  });
  it("reads the route, key date and dangerous goods review from the order", () => {
    expect(routeOf("IMPORT", { originPoint: "Jebel Ali", arrivalPoint: "Mogadishu port" })).toBe("Jebel Ali → Mogadishu port");
    expect(routeOf("EXPORT", { departurePoint: "Berbera", destinationCountry: "UAE" })).toBe("Berbera → UAE");
    expect(routeOf("IMPORT", {})).toBe("—");
    expect(keyDateOf("IMPORT", { eta: "2027-01-12" })).toBe("2027-01-12");
    expect(keyDateOf("EXPORT", { cargoReadyDate: "2027-02-01T10:00" })).toBe("2027-02-01");
    expect(dgPending({ dangerousGoods: "yes" })).toBe(true);
    expect(dgPending({ dangerousGoods: "yes", dgReviewedAt: "2027-01-01T10:00:00Z" })).toBe(false);
    expect(dgPending({ dangerousGoods: "no" })).toBe(false);
  });
});
