import { describe, expect, it, vi } from "vitest";
import { parseCar } from "./car-input";
import { toCar, type CarRow } from "./cars";

vi.mock("server-only", () => ({}));

const form = (fields: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(fields)) f.set(k, v);
  return f;
};
const own = { custom: "1", name: "Renault Clio 2019", fuel: "diesel", tank: "45", consumption: "4,8" };
const row = { id: "1", last_used_at: null, created_at: "2026-12-01T00:00:00Z" };

describe("a car that is not on the list", () => {
  it("is saved with what the driver typed and planned with it", () => {
    const parsed = parseCar(form({ ...own, name: "  Renault   Clio 2019 " }));
    expect(parsed).toEqual({
      car: { model_id: null, fuel: "diesel", own_consumption: 4.8, custom_name: "Renault Clio 2019", custom_tank_l: 45 },
    });
    if ("error" in parsed) throw new Error(parsed.error);
    expect(toCar({ ...row, ...parsed.car })).toMatchObject({
      modelName: "Renault Clio 2019", tankL: 45, consumption: 4.8, consumptionSource: "own",
    });
  });

  it.each([
    ["name", "", "make and model"],
    ["name", "x".repeat(61), "make and model"],
    ["fuel", "electric", "petrol or diesel"],
    ["tank", "", "tank size"],
    ["tank", "13", "not gallons"],
    ["tank", "151", "tank size"],
    ["consumption", "", "consumption"],
    ["consumption", "45", "not mpg"],
  ])("needs a valid %s (%j)", (field, value, message) => {
    expect(parseCar(form({ ...own, [field]: value }))).toEqual({ error: expect.stringContaining(message) });
  });
});

describe("a listed car", () => {
  const listed = { model: "vw-golf", fuel: "petrol", consumption: "" };

  it("may leave the consumption empty, and ignores custom values", () => {
    expect(parseCar(form({ ...listed, name: "Other", tank: "99" }))).toEqual({
      car: { model_id: "vw-golf", fuel: "petrol", own_consumption: null, custom_name: null, custom_tank_l: null },
    });
  });

  it("is refused with a fuel it is not sold with, or a consumption that is no number", () => {
    expect(parseCar(form({ ...listed, model: "vw-t-roc", fuel: "diesel" }))).toHaveProperty("error");
    expect(parseCar(form({ ...listed, consumption: "abc" }))).toHaveProperty("error");
  });

  it("still loads before migration 0008, when the custom columns are missing", () => {
    const old = { ...row, model_id: "vw-golf", fuel: "petrol", own_consumption: null } as CarRow;
    expect(toCar(old)).toMatchObject({ modelName: "VW Golf", tankL: 48, consumption: 7.2, consumptionSource: "typical" });
  });
});
