import { describe, expect, it } from "vitest";
import { readEnds } from "./trip-input";

describe("start and destination from the browser", () => {
  const to = { placeId: "b", label: "B" };
  it("takes an address or the phone's location as the start", () => {
    expect(readEnds({ from: { placeId: "a", label: "A" }, to })).toEqual({ from: { placeId: "a", label: "A" }, to });
    expect(readEnds({ from: { lat: 47.4, lng: 8.5 }, to })).toMatchObject({ from: { placeId: "", position: { lat: 47.4, lng: 8.5 } } });
  });
  it("explains what is wrong", () => {
    expect(readEnds({ from: { placeId: "a" } })).toContain("destination");
    expect(readEnds({ to })).toContain("start");
    expect(readEnds({ from: { placeId: "b" }, to })).toContain("same place");
    expect(readEnds({ from: { lat: 95, lng: 8.5 }, to })).toContain("location");
  });
});
