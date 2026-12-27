import { readFileSync } from "node:fs";
import type { SupabaseClient } from "@supabase/supabase-js";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_SETTINGS, INITIAL_ROW, loadSettings } from "./settings";

vi.mock("server-only", () => ({}));
afterEach(() => vi.restoreAllMocks());

const db = (result: unknown) =>
  ({ from: () => ({ select: () => ({ single: async () => result }) }) }) as unknown as SupabaseClient;

describe("settings from the database", () => {
  it("uses the shared values", async () => {
    const row = { ...INITIAL_ROW, full_tank_within_km: "15", extra_stop_eur: 4 };
    expect(await loadSettings(db({ data: row, error: null }))).toMatchObject({ fullTankWithinKm: 15, extraStopEur: 4 });
  });

  it("keeps working before migration 0007, when the new column is missing", async () => {
    const old: Partial<typeof INITIAL_ROW> = { ...INITIAL_ROW, extra_stop_eur: 4 };
    delete old.full_tank_within_km;
    expect(await loadSettings(db({ data: old, error: null }))).toMatchObject({ fullTankWithinKm: 10, extraStopEur: 4 });
  });

  it("uses the initial values only while the table is missing, and fails on any other error", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await loadSettings(db({ data: null, error: { code: "PGRST205", message: "" } }))).toEqual(DEFAULT_SETTINGS);
    await expect(loadSettings(db({ data: null, error: { code: "500", message: "down" } }))).rejects.toThrow("down");
  });

  it("starts with the values the migrations set", () => {
    const sql = ["0005_settings", "0007_full_tank", "0008_quick_finder"].map((f) => readFileSync(`supabase/migrations/${f}.sql`, "utf8")).join("\n");
    for (const [column, value] of Object.entries(INITIAL_ROW)) {
      expect(sql).toMatch(new RegExp(`^  (?:add column if not exists )?${column} \\w+ not null default ${String(value).replace(".", "\\.")} check`, "m"));
    }
  });
});
