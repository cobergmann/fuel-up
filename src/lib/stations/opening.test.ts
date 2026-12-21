import { describe, expect, it } from "vitest";
import { viennaTime } from "../planner/time";
import { austrianHolidays, openingFromHours } from "./opening";

const week = (from: string, to: string) =>
  ["MO", "DI", "MI", "DO", "FR", "SA"].map((day) => ({ day, from, to }));

describe("openingFromHours", () => {
  it("treats 00:00–24:00 as open all day", () => {
    const o = openingFromHours([...week("00:00", "24:00"), { day: "SO", from: "00:00", to: "24:00" }]);
    expect(o(viennaTime(2026, 11, 21, 3, 0))).toEqual({ open: true, closesAt: null });
  });

  it("treats 00:00–00:00 as closed and reports closing time otherwise", () => {
    const o = openingFromHours([...week("07:00", "19:00"), { day: "SO", from: "00:00", to: "00:00" }]);
    const mon = o(viennaTime(2026, 11, 21, 18, 40)); // Monday 21 Dec 2026
    expect(mon.open).toBe(true);
    expect(mon.closesAt?.getTime()).toBe(viennaTime(2026, 11, 21, 19, 0).getTime());
    expect(o(viennaTime(2026, 11, 21, 19, 0)).open).toBe(false);
    expect(o(viennaTime(2026, 11, 20, 12, 0)).open).toBe(false); // Sunday
  });

  it("uses holiday hours on Austrian public holidays, falling back to Sunday", () => {
    const o = openingFromHours([...week("06:00", "22:00"), { day: "SO", from: "08:00", to: "20:00" }]);
    // 25 Dec 2026 is a Friday and a holiday.
    expect(o(viennaTime(2026, 11, 25, 7, 0)).open).toBe(false);
    expect(o(viennaTime(2026, 11, 25, 9, 0)).open).toBe(true);
  });

  it("knows Easter-based holidays", () => {
    // Easter Sunday 2027 is 28 March, so Easter Monday is 29 March.
    expect(austrianHolidays(2027).has("2-29")).toBe(true);
  });
});
