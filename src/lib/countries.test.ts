import { describe, expect, it } from "vitest";
import { austriaAtKm, inAustria, inGermany, routeCountries } from "./countries";
import type { LatLng } from "./geo";

const wien = { lat: 48.2082, lng: 16.3738 };
const linz = { lat: 48.3069, lng: 14.2858 };
const salzburg = { lat: 47.8095, lng: 13.055 };
const traunstein = { lat: 47.8676, lng: 12.6406 }; // A8, Deutsches Eck
const rosenheim = { lat: 47.8564, lng: 12.1225 };
const innsbruck = { lat: 47.2692, lng: 11.4041 };
const muenchen = { lat: 48.1351, lng: 11.582 };
const bozen = { lat: 46.4987, lng: 11.3548 };
const brno = { lat: 49.1951, lng: 16.6068 };

describe("borders", () => {
  it("knows Austrian cities", () => {
    for (const p of [wien, linz, salzburg, innsbruck, { lat: 47.5031, lng: 9.7471 }, { lat: 46.6247, lng: 14.3053 }]) expect(inAustria(p)).toBe(true);
  });

  it("rejects places across the border", () => {
    for (const p of [traunstein, { lat: 47.6936, lng: 12.7997 }, muenchen, bozen, brno]) expect(inAustria(p)).toBe(false);
  });

  it("accepts points just over the line, within the tolerance", () => {
    expect(inAustria({ lat: 47.795, lng: 12.99 })).toBe(true); // Saalach bridge, Salzburg–Freilassing border
  });

  it("knows German places, and that other neighbours are not German", () => {
    for (const p of [traunstein, muenchen, { lat: 53.5511, lng: 9.9937 }, { lat: 54.4, lng: 13.4 }]) expect(inGermany(p)).toBe(true);
    for (const p of [wien, bozen, brno, { lat: 47.3769, lng: 8.5417 }]) expect(inGermany(p)).toBe(false);
  });
});

describe("routeCountries", () => {
  const check = (points: LatLng[]) => routeCountries(points, 100);

  it("has nothing abroad on an Austrian route", () => {
    expect(check([wien, linz, salzburg])).toEqual({ abroad: [], germany: [] });
  });

  it("finds the German stretch, in km along the route", () => {
    const { germany } = check([salzburg, traunstein, rosenheim, innsbruck]);
    expect(germany).toHaveLength(1);
    expect(germany[0].fromKm).toBeGreaterThan(0);
    expect(germany[0].toKm).toBeGreaterThan(germany[0].fromKm);
    expect(germany[0].toKm).toBeLessThan(100);
  });

  it("covers a German start or destination up to the end of the route", () => {
    expect(check([salzburg, traunstein, muenchen]).germany[0].toKm).toBeCloseTo(100);
    expect(check([muenchen, traunstein, salzburg]).germany[0].fromKm).toBe(0);
  });

  it("finds every stretch outside Austria, whatever the country", () => {
    const { abroad, germany } = check([{ lat: 47.3769, lng: 8.5417 }, { lat: 47.42, lng: 9.37 }, innsbruck, bozen]);
    expect(germany).toEqual([]);
    expect(abroad).toHaveLength(2);
    expect(abroad[0].fromKm).toBe(0);
    expect(abroad[0].toKm).toBeLessThan(abroad[1].fromKm);
    expect(abroad[1].toKm).toBeCloseTo(100);
  });

  it("knows where a route gets to Austria", () => {
    expect(austriaAtKm(check([salzburg, muenchen]), 100)).toBe(0);
    expect(austriaAtKm(check([muenchen, traunstein, salzburg]), 100)).toBeGreaterThan(50);
    expect(austriaAtKm(check([muenchen, traunstein]), 100)).toBeNull();
  });
});
