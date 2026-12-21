import { Logo } from "@/components/ui";
import { signUp } from "../actions";
import { AuthForm } from "../AuthForm";

export default function SignUpPage() {
  return (
    <main className="flex flex-1 flex-col">
      <header className="flex h-11 items-center px-5 pt-4"><Logo /></header>
      <h1 className="mx-5 mt-6 text-[28px] leading-[1.15] font-semibold">Stop paying motorway prices</h1>
      <p className="mx-5 mt-2 text-sm leading-[1.4] text-muted">
        Enter where you’re going and the range left in your tank. You get the stops that cost least, and what you save.
      </p>
      <AuthForm action={signUp} mode="signup" />
    </main>
  );
}
