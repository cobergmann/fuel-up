import { Logo } from "@/components/ui";
import { signIn } from "../actions";
import { AuthForm } from "../AuthForm";

export default function SignInPage() {
  return (
    <main className="flex flex-1 flex-col">
      <header className="flex h-11 items-center px-5 pt-4"><Logo /></header>
      <h1 className="mx-5 mt-6 text-[28px] leading-[1.15] font-semibold">Sign in</h1>
      <AuthForm action={signIn} mode="signin" />
    </main>
  );
}
