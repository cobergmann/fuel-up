import { afterEach, describe, expect, it, vi } from "vitest";
import { stationsNear } from "./econtrol";

afterEach(() => vi.unstubAllGlobals());

describe("stationsNear", () => {
  it("keeps stations that E-Control returns without a name", async () => {
    const location = { address: "Obernondorf 34", postalCode: "3914", city: "Obernondorf", latitude: 48.536, longitude: 15.246 };
    const raw = [{ id: 30252, location }, { id: 1, name: " ", location }, { id: 2, name: " OMV ", location }];
    vi.stubGlobal("fetch", async () => new Response(JSON.stringify(raw), { status: 200 }));
    const list = await stationsNear(48.5, 15.2, "diesel");
    expect(list.map((s) => s.name)).toEqual(["Fuel station", "Fuel station", "OMV"]);
  });
});
