import "server-only";
import { redirect } from "next/navigation";
import { supabaseServer } from "./supabase/server";

export type CurrentUser = { id: string; email: string };

/** The signed-in user, or a redirect to sign-up. */
export async function requireUser(): Promise<CurrentUser> {
  const supabase = await supabaseServer();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/signup");
  return { id: user.id, email: user.email ?? "" };
}
