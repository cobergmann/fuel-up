import { describe, expect, it } from "vitest";
import { inAustria, routeWithinAustria } from "./austria";

describe("Austria border", () => {
  it("knows Austrian cities", () => {
    for (const p of [
      { lat: 48.2082, lng: 16.3738 }, // Wien
      { lat: 47.8095, lng: 13.055 }, // Salzburg
      { lat: 47.2692, lng: 11.4041 }, // Innsbruck
      { lat: 47.5031, lng: 9.7471 }, // Bregenz
      { lat: 46.6247, lng: 14.3053 }, // Klagenfurt
    ])
      expect(inAustria(p)).toBe(true);
  });

  it("rejects places across the border", () => {
    for (const p of [
      { lat: 47.8676, lng: 12.6406 }, // Traunstein (A8, Deutsches Eck)
      { lat: 47.6936, lng: 12.7997 }, // Schneizlreuth (B21, Kleines Deutsches Eck)
      { lat: 48.1351, lng: 11.582 }, // München
      { lat: 46.4987, lng: 11.3548 }, // Bozen
      { lat: 49.1951, lng: 16.6068 }, // Brno
    ])
      expect(inAustria(p)).toBe(false);
  });

  it("accepts points just over the line, within the tolerance", () => {
    expect(inAustria({ lat: 47.795, lng: 12.99 })).toBe(true); // Saalach bridge, Salzburg–Freilassing border
  });

  it("checks a whole route", () => {
    const viaGermany = [
      { lat: 47.8095, lng: 13.055 },
      { lat: 47.8676, lng: 12.6406 },
      { lat: 47.2692, lng: 11.4041 },
    ];
    expect(routeWithinAustria(viaGermany)).toBe(false);
    expect(routeWithinAustria([{ lat: 48.2082, lng: 16.3738 }, { lat: 47.8095, lng: 13.055 }])).toBe(true);
  });
});
