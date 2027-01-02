import { describe, expect, it } from "vitest";
import { MockPlaces, MockRouting } from "./mock";

describe("mock Google providers", () => {
  it("routes Salzburg to Vienna within Austria", async () => {
    const r = await new MockRouting().computeRoute({ placeId: "mock:salzburg-hbf" }, { placeId: "mock:wien-westbahnhof" }, new Date());
    expect(r.countries.germany).toEqual([]);
    expect(r.distanceKm).toBeGreaterThan(280);
    expect(r.distanceKm).toBeLessThan(320);
  });

  it("sends Salzburg to Innsbruck through Germany", async () => {
    const r = await new MockRouting().computeRoute({ placeId: "mock:salzburg-hbf" }, { placeId: "mock:innsbruck-hbf" }, new Date());
    expect(r.countries.elsewhere).toBe(false);
    expect(r.countries.germany).toHaveLength(1);
  });

  it("gives larger detours to stations further off the route", async () => {
    const routing = new MockRouting();
    const r = await routing.computeRoute({ placeId: "mock:linz-hbf" }, { placeId: "mock:wien-hbf" }, new Date());
    const d = await routing.detours(
      r,
      [
        { id: "on", position: r.points[50], routeKm: 50 },
        { id: "off", position: { lat: r.points[50].lat + 0.03, lng: r.points[50].lng }, routeKm: 50 },
      ],
      new Date(),
    );
    expect(d.get("on")).toEqual({ min: 0.5, km: 0 });
    expect(d.get("off")!.min).toBeGreaterThan(1);
    expect(d.get("off")!.km).toBeGreaterThan(1);
  });

  it("routes Zürich to Innsbruck through Switzerland, and offers Zürich only to the quick finder", async () => {
    const r = await new MockRouting().computeRoute({ placeId: "mock:zuerich-hb" }, { placeId: "mock:innsbruck-hbf" }, new Date());
    expect(r.countries.elsewhere).toBe(true);
    expect(r.countries.abroad[0].fromKm).toBe(0);
    expect(r.countries.abroad[0].toKm).toBeLessThan(r.distanceKm);
    expect(await new MockPlaces().suggest("zürich")).toEqual([]);
    expect(await new MockPlaces().suggest("zürich", "", true)).toHaveLength(1);
  });

  it("suggests places by text", async () => {
    const s = await new MockPlaces().suggest("westbahn");
    expect(s[0].placeId).toBe("mock:wien-westbahnhof");
  });
});
