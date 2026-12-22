import { readFileSync } from "node:fs";
import type { SupabaseClient } from "@supabase/supabase-js";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_SETTINGS, INITIAL_ROW, loadSettings, saveMinStop } from "./settings";

vi.mock("server-only", () => ({}));
afterEach(() => vi.restoreAllMocks());

const db = (shared: unknown, own: unknown = { data: null, error: null }) =>
  ({
    from: (table: string) => ({
      select: () => ({ single: async () => shared, maybeSingle: async () => (table === "user_settings" ? own : shared) }),
    }),
  }) as unknown as SupabaseClient;

describe("settings from the database", () => {
  it("uses the shared values, and the user's own minimum over the shared one", async () => {
    const row = { ...INITIAL_ROW, min_stop_l: "15", extra_stop_eur: 4 };
    expect(await loadSettings(db({ data: row, error: null }))).toMatchObject({ settings: { minStopL: 15, extraStopEur: 4 }, defaultMinStopL: 15 });
    const own = { data: { min_stop_l: 20 }, error: null };
    expect(await loadSettings(db({ data: row, error: null }, own))).toMatchObject({ settings: { minStopL: 20 }, defaultMinStopL: 15 });
  });

  it("keeps working between migrations 0005 and 0006, when only the litre columns are missing", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const old = { ...INITIAL_ROW, min_stop_l: undefined, extra_stop_eur: 4 };
    delete old.min_stop_l;
    const r = await loadSettings(db({ data: old, error: null }, { data: null, error: { code: "42703", message: "" } }));
    expect(r.settings).toMatchObject({ minStopL: 12, extraStopEur: 4 });
  });

  it("uses the initial values only while the table is missing, and fails on any other error", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect((await loadSettings(db({ data: null, error: { code: "PGRST205", message: "" } }))).settings).toEqual(DEFAULT_SETTINGS);
    await expect(loadSettings(db({ data: null, error: { code: "500", message: "down" } }))).rejects.toThrow("down");
  });

  it("saves the shared value as null, so the user keeps following it", async () => {
    const upsert = vi.fn(async () => ({ error: null }));
    const client = { from: () => ({ upsert }) } as unknown as SupabaseClient;
    await saveMinStop(client, "u", 12, 12);
    await saveMinStop(client, "u", 25, 12);
    expect(upsert.mock.calls).toEqual([[{ user_id: "u", min_stop_l: null }], [{ user_id: "u", min_stop_l: 25 }]]);
  });

  it("starts with the values the migrations set", () => {
    const sql = ["0005_settings", "0006_min_stop_litres"].map((f) => readFileSync(`supabase/migrations/${f}.sql`, "utf8")).join("\n");
    for (const [column, value] of Object.entries(INITIAL_ROW)) {
      expect(sql).toMatch(new RegExp(`^  (?:add column if not exists )?${column} \\w+ not null default ${String(value).replace(".", "\\.")} check`, "m"));
    }
  });
});
