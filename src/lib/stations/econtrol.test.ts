import { afterEach, describe, expect, it, vi } from "vitest";
import { EControlDataError, EControlError, stationsNear } from "./econtrol";

afterEach(() => vi.unstubAllGlobals());

const location = { address: "Obernondorf 34", postalCode: "3914", city: "Obernondorf", latitude: 48.536, longitude: 15.246 };
const near = (body: unknown, status = 200, signal?: AbortSignal) => {
  vi.stubGlobal("fetch", async () => new Response(typeof body === "string" ? body : JSON.stringify(body), { status }));
  return stationsNear(48.5, 15.2, "diesel", signal);
};

describe("stationsNear", () => {
  it("keeps stations without a name, address or price", async () => {
    const { stations, problems } = await near([
      { id: 30252, location },
      { id: 1, name: " ", location: { ...location, address: null, postalCode: undefined } },
      { id: 2, name: " OMV ", location, prices: [{ fuelType: "DIE", amount: 1.6 }] },
    ]);
    expect(stations.map((s) => [s.name, s.address, s.price])).toEqual([
      [null, "Obernondorf 34, 3914 Obernondorf", null],
      [null, "Obernondorf", null],
      ["OMV", "Obernondorf 34, 3914 Obernondorf", 1.6],
    ]);
    expect(problems.map((p) => p.problems)).toEqual([["no name"], ["no name", "no street", "no postcode"]]);
  });

  it("skips records without an ID or position, and reports them", async () => {
    const { stations, problems } = await near([null, { id: 5, name: "A" }, { name: "B", location }, { id: 6, name: "C", location: { ...location, latitude: "x" } }]);
    expect(stations).toEqual([]);
    expect(problems.map((p) => [p.id, p.skipped])).toEqual([["unknown", true], ["5", true], ["unknown", true], ["6", true]]);
  });

  it("drops unreadable prices and opening hours", async () => {
    const { stations, problems } = await near([
      { id: 1, name: "A", location, prices: [null, { fuelType: "DIE", amount: "1.6" }], openingHours: [{ day: "MO" }, { day: "DI", from: "08:00", to: "20:00" }] },
      { id: 2, name: "B", location, prices: {}, openingHours: null },
    ]);
    expect(stations.map((s) => [s.price, s.hours.length])).toEqual([[null, 1], [null, 0]]);
    expect(problems).toMatchObject([{ id: "1", skipped: false, problems: ["unreadable opening hours", "unreadable price"] }]);
  });

  it("tells an outage, an unusable answer and a timeout apart", async () => {
    await expect(near("down", 503)).rejects.toThrow(EControlError);
    await expect(near({ error: "x" })).rejects.toThrow(EControlDataError);
    await expect(near("<html>")).rejects.toThrow(EControlDataError);
    vi.stubGlobal("fetch", async () => { throw new DOMException("late", "TimeoutError"); });
    await expect(stationsNear(48, 15, "diesel", AbortSignal.abort())).rejects.toThrow("late");
  });
});
