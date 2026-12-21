import { describe, expect, it } from "vitest";
import { mutualNearest } from "./match";

// ~0.0009° latitude ≈ 100 m.
describe("mutualNearest", () => {
  it("matches records that are each other's nearest within 150 m", () => {
    const ec = [{ id: "e1", lat: 48.0, lng: 16.0 }];
    const osm = [{ id: "o1", lat: 48.0009, lng: 16.0 }, { id: "o2", lat: 48.01, lng: 16.0 }];
    expect(mutualNearest(ec, osm)).toEqual(new Map([["e1", "o1"]]));
  });

  it("does not match beyond 150 m", () => {
    expect(mutualNearest([{ id: "e1", lat: 48.0, lng: 16.0 }], [{ id: "o1", lat: 48.0018, lng: 16.0 }]).size).toBe(0);
  });

  it("does not match when the other record is nearer to someone else", () => {
    const ec = [{ id: "e1", lat: 48.0, lng: 16.0 }, { id: "e2", lat: 48.0008, lng: 16.0 }];
    const osm = [{ id: "o1", lat: 48.0009, lng: 16.0 }];
    expect(mutualNearest(ec, osm)).toEqual(new Map([["e2", "o1"]]));
  });
});
