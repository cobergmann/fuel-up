import "server-only";
import { createHmac } from "node:crypto";
import { googleMode } from "./google";
import { supabaseAdmin } from "./supabase/admin";

const REFUSED = {
  visitor: "You’ve reached today’s limit for searching without an account. Sign in to keep going.",
  total: "Searching without an account has reached its limit for today. Sign in, or try again tomorrow.",
  unavailable: "Searching without an account isn’t available right now. Sign in, or try again later.",
};

/**
 * Counts one use by a visitor without an account. Returns null if it is allowed, else what to tell them.
 * Mock mode costs nothing and has no limit. In live mode, no working limit means no use: these
 * calls are open to anyone and Google bills us for them.
 */
export async function refuseVisitor(request: Request, kind: "search" | "lookup"): Promise<string | null> {
  if (googleMode() === "mock") return null;
  const admin = supabaseAdmin();
  if (!admin) {
    console.error("quick finder is off: SUPABASE_SECRET_KEY is not set");
    return REFUSED.unavailable;
  }
  // Vercel sets x-real-ip itself; a visitor can't fake it.
  const ip = request.headers.get("x-real-ip") ?? "unknown";
  const visitor = createHmac("sha256", process.env.SUPABASE_SECRET_KEY!).update(ip).digest("hex").slice(0, 32);
  const { data, error } = await admin.rpc("take_quick_use", { p_kind: kind, p_visitor: visitor });
  if (data === "ok") return null;
  if (data === "visitor" || data === "total") return REFUSED[data as "visitor" | "total"];
  console.error("quick finder is off: could not count the use", error);
  return REFUSED.unavailable;
}
