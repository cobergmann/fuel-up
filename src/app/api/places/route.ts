import { placesProvider } from "@/lib/google";
import { refuseVisitor } from "@/lib/quota";
import { supabaseServer } from "@/lib/supabase/server";

/** Address suggestions for start and destination, limited to Austria and Germany for the trip planner. */
export async function GET(request: Request) {
  const supabase = await supabaseServer();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  const url = new URL(request.url);
  const q = url.searchParams.get("q") ?? "";
  const session = url.searchParams.get("session") ?? "";
  // The quick finder needs addresses too, so visitors without an account may look some up. It also
  // takes trips from and to other countries, which the trip planner refuses.
  const refused = user ? null : await refuseVisitor(request, "lookup");
  if (refused) return Response.json({ error: refused }, { status: 429 });
  try {
    const suggestions = await placesProvider().suggest(q, session, !user);
    return Response.json({ suggestions, provider: placesProvider().kind });
  } catch (e) {
    // Google's error text (never the key) goes to the server log, for debugging.
    console.error("places failed", e);
    return Response.json({ error: "Address search is unavailable. Try again in a few minutes." }, { status: 502 });
  }
}
