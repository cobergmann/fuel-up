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
    const row = { ...INITIAL_ROW, min_stop_eur: "25", extra_stop_eur: 4 };
    expect(await loadSettings(db({ data: row, error: null }))).toMatchObject({ settings: { minStopEur: 25, extraStopEur: 4 }, defaultMinStopEur: 25 });
    const own = { data: { min_stop_eur: 40 }, error: null };
    expect(await loadSettings(db({ data: row, error: null }, own))).toMatchObject({ settings: { minStopEur: 40 }, defaultMinStopEur: 25 });
  });

  it("uses the initial values only while the table is missing, and fails on any other error", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect((await loadSettings(db({ data: null, error: { code: "PGRST205", message: "" } }))).settings).toEqual(DEFAULT_SETTINGS);
    await expect(loadSettings(db({ data: null, error: { code: "500", message: "down" } }))).rejects.toThrow("down");
  });

  it("saves the shared value as null, so the user keeps following it", async () => {
    const upsert = vi.fn(async () => ({ error: null }));
    const client = { from: () => ({ upsert }) } as unknown as SupabaseClient;
    await saveMinStop(client, "u", 20, 20);
    await saveMinStop(client, "u", 35, 20);
    expect(upsert.mock.calls).toEqual([[{ user_id: "u", min_stop_eur: null }], [{ user_id: "u", min_stop_eur: 35 }]]);
  });

  it("starts with the values the migration sets", () => {
    const sql = readFileSync("supabase/migrations/0005_settings.sql", "utf8");
    for (const [column, value] of Object.entries(INITIAL_ROW)) {
      expect(sql).toMatch(new RegExp(`^  ${column} \\w+ not null default ${String(value).replace(".", "\\.")} check`, "m"));
    }
  });
});
