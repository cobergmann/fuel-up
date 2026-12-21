import { describe, expect, it } from "vitest";
import { osmIdFromOsmium, parseOsmFeatures } from "./osm";

const line = (f: object) => "\x1e" + JSON.stringify(f);

describe("osmium ids", () => {
  it("maps typed ids and area ids to OpenStreetMap objects", () => {
    expect(osmIdFromOsmium("n123")).toBe("node/123");
    expect(osmIdFromOsmium("w45")).toBe("way/45");
    expect(osmIdFromOsmium("a90")).toBe("way/45");
    expect(osmIdFromOsmium("a91")).toBe("relation/45");
    expect(osmIdFromOsmium("x1")).toBeNull();
  });
});

describe("parseOsmFeatures", () => {
  const square = [[13.0, 47.8], [13.001, 47.8], [13.001, 47.801], [13.0, 47.801], [13.0, 47.8]];
  const input = [
    line({ id: "n1", properties: { amenity: "fuel", name: "Shell Salzburg", brand: "Shell", opening_hours: "24/7" }, geometry: { type: "Point", coordinates: [13.05, 47.81] } }),
    // A station drawn as a building: exported as a line and as an area; counted once.
    line({ id: "w2", properties: { amenity: "fuel", brand: "OMV" }, geometry: { type: "LineString", coordinates: square } }),
    line({ id: "a4", properties: { amenity: "fuel", brand: "OMV" }, geometry: { type: "MultiPolygon", coordinates: [[square]] } }),
    // Over the border (München): left out.
    line({ id: "n3", properties: { amenity: "fuel", name: "Aral" }, geometry: { type: "Point", coordinates: [11.58, 48.135] } }),
    // Service area as a multipolygon relation (outline split over several ways in OpenStreetMap).
    line({ id: "a11", properties: { highway: "services", name: "Raststation Mondsee" }, geometry: { type: "MultiPolygon", coordinates: [[square]] } }),
    // A member node with other tags: ignored.
    line({ id: "n9", properties: { barrier: "gate" }, geometry: { type: "Point", coordinates: [13.0, 47.8] } }),
    "",
  ].join("\n");

  it("reads stations in Austria with name, brand and opening hours", () => {
    const { stations } = parseOsmFeatures(input);
    expect(stations.map((s) => s.sourceId).sort()).toEqual(["node/1", "way/2"]);
    expect(stations.find((s) => s.sourceId === "node/1")).toMatchObject({ name: "Shell Salzburg", brand: "Shell", openingHours: "24/7", lat: 47.81, lng: 13.05 });
    const omv = stations.find((s) => s.sourceId === "way/2")!;
    expect(omv.name).toBe("OMV"); // falls back to the brand
    expect(omv.lat).toBeCloseTo(47.8005);
  });

  it("reads service areas as multipolygons, relations included", () => {
    const { serviceAreas } = parseOsmFeatures(input);
    expect(serviceAreas).toEqual([{ sourceId: "relation/5", name: "Raststation Mondsee", geojson: { type: "MultiPolygon", coordinates: [[square]] } }]);
  });
});
