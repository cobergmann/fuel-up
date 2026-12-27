import { afterEach, describe, expect, it, vi } from "vitest";
import { refuseVisitor } from "./quota";
import { supabaseAdmin } from "./supabase/admin";

vi.mock("server-only", () => ({}));
vi.mock("./supabase/admin", () => ({ supabaseAdmin: vi.fn() }));
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

const request = new Request("http://x", { headers: { "x-real-ip": "192.0.2.7" } });
const live = (answer: unknown) => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.stubEnv("GOOGLE_MODE", "live");
  vi.stubEnv("SUPABASE_SECRET_KEY", "k");
  const rpc = vi.fn(async (name: string, args: Record<string, string>) => (void name, void args, answer));
  vi.mocked(supabaseAdmin).mockReturnValue(answer === null ? null : ({ rpc } as unknown as ReturnType<typeof supabaseAdmin>));
  return rpc;
};

describe("the limit for visitors without an account", () => {
  it("allows a counted use, without passing on the IP address", async () => {
    const rpc = live({ data: "ok", error: null });
    expect(await refuseVisitor(request, "search")).toBeNull();
    expect(JSON.stringify(rpc.mock.calls)).not.toContain("192.0.2.7");
  });

  it.each([
    ["the visitor's limit is reached", { data: "visitor", error: null }, "You’ve reached"],
    ["the shared limit is reached", { data: "total", error: null }, "reached its limit"],
    ["counting fails, e.g. before migration 0008", { data: null, error: { code: "PGRST202" } }, "isn’t available"],
    ["there is no secret key", null, "isn’t available"],
  ])("refuses when %s", async (_, answer, message) => {
    live(answer);
    expect(await refuseVisitor(request, "search")).toContain(message);
  });

  it("does not limit mock mode", async () => {
    live(null);
    vi.stubEnv("GOOGLE_MODE", "mock");
    expect(await refuseVisitor(request, "search")).toBeNull();
  });
});
