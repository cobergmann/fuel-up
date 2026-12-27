"use client";

import Link from "next/link";
import { useActionState } from "react";
import { ArrowRight, ErrorText } from "@/components/ui";
import type { AuthState } from "./actions";

type Props = {
  action: (prev: AuthState, form: FormData) => Promise<AuthState>;
  mode: "signup" | "signin";
};

export function AuthForm({ action, mode }: Props) {
  const [state, formAction, pending] = useActionState(action, {});
  const signup = mode === "signup";

  return (
    <form action={formAction} className="flex flex-1 flex-col">
      <div className="mx-5 mt-7 flex flex-col gap-1.5">
        <label htmlFor="email" className="field-label">Email</label>
        <input id="email" name="email" type="email" autoComplete="email" required defaultValue={state.email}
          placeholder="you@example.com" className="field-input" />
      </div>
      <div className="mx-5 mt-5 flex flex-col gap-1.5">
        <label htmlFor="password" className="field-label">Password</label>
        <input id="password" name="password" type="password" required minLength={signup ? 6 : undefined}
          autoComplete={signup ? "new-password" : "current-password"} className="field-input" />
        {signup && <span className="hint">6 characters or more.</span>}
      </div>
      <div className="mx-5 mt-4">
        <ErrorText>{state.error}</ErrorText>
      </div>
      <div className="mt-auto flex flex-col gap-2.5 px-5 pt-4 pb-5">
        <button type="submit" disabled={pending} className="btn-primary">
          {pending ? (signup ? "Creating account…" : "Signing in…") : signup ? "Create account" : "Sign in"}
          <ArrowRight />
        </button>
        <p className="hint text-center">
          {signup ? "Have an account? " : "New here? "}
          <Link href={signup ? "/signin" : "/signup"} className="font-semibold text-ink">
            {signup ? "Sign in" : "Create an account"}
          </Link>
          {" · "}
          <Link href="/" className="font-semibold text-ink">Continue without an account</Link>
        </p>
      </div>
    </form>
  );
}
