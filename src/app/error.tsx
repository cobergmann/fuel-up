"use client";

import { Logo } from "@/components/ui";

export default function ErrorPage({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <main className="flex flex-1 flex-col">
      <header className="flex h-11 items-center px-5 pt-4"><Logo /></header>
      <h1 className="mx-5 mt-6 text-[28px] leading-[1.15] font-semibold">Something went wrong</h1>
      <p className="mx-5 mt-2 text-sm leading-[1.4] text-muted">Try again in a few minutes.</p>
      <div className="mt-auto px-5 pt-4 pb-5">
        <button type="button" onClick={reset} className="btn-primary">Try again</button>
      </div>
    </main>
  );
}
