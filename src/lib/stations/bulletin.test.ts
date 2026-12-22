import { describe, expect, it } from "vitest";
import { parseAverages } from "./bulletin";

const csv = `17,1.0,cut-off first line
2026-12-07,AT,Austria,1.649,1.991,1.611
2026-12-07,DE,Germany,1.933,2.101,1.593
2026-12-14,AT,Austria,1.635,1.910,1.568
2026-12-14,FR,France,1.800,1.900,1.568
2026-12-14,DE,Germany,1.925,2.080,1.562
2026-12-21,DE,Germany,1.900,2.000,1.562
`;

describe("EU bulletin averages", () => {
  it("takes the newest week that has both countries", () => {
    expect(parseAverages(csv, "petrol", new Date("2026-12-22"))).toEqual({ germany: 1.925, austria: 1.635 });
    expect(parseAverages(csv, "diesel", new Date("2026-12-22"))).toEqual({ germany: 2.08, austria: 1.91 });
  });
  it("ignores stale or unreadable data", () => {
    expect(parseAverages(csv, "petrol", new Date("2027-04-01"))).toBeNull();
    expect(parseAverages("<html>", "petrol", new Date("2026-12-22"))).toBeNull();
  });
});
