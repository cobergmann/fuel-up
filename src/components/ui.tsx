import Link from "next/link";
import type { ReactNode } from "react";

export function Logo() {
  return (
    <div className="flex items-center gap-2">
      <svg width="26" height="26" viewBox="0 0 26 26" aria-hidden="true">
        <rect width="26" height="26" rx="4" fill="#1E6B47" />
        <path d="M8 20V7h7v13M8 12h7M15 10l3 2v6a1.5 1.5 0 0 0 3 0V10l-2-3" stroke="#fff" strokeWidth="1.8" fill="none" strokeLinejoin="round" />
      </svg>
      <span className="font-display text-xl font-bold tracking-[0.06em]">FUEL STOP</span>
    </div>
  );
}

export function ArrowRight() {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" aria-hidden="true">
      <path d="M5 12h14M13 6l6 6-6 6" />
    </svg>
  );
}

export function BackLink({ href, label, title }: { href: string; label: string; title: string }) {
  return (
    <header className="flex items-center gap-3 px-5 pt-4">
      <Link href={href} aria-label={label} className="btn-outline w-11 px-0">
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" aria-hidden="true">
          <path d="M19 12H5M11 6l-6 6 6 6" />
        </svg>
      </Link>
      <span className="text-base font-semibold">{title}</span>
    </header>
  );
}

export function PageTitle({ children }: { children: ReactNode }) {
  return <h1 className="mx-5 mt-6 text-[28px] leading-[1.15] font-semibold">{children}</h1>;
}

export function ErrorText({ children }: { children?: ReactNode }) {
  if (!children) return null;
  return (
    <p role="alert" className="text-[14px] leading-[1.4] font-medium text-[#8a2a1b]">
      {children}
    </p>
  );
}

/** For Client Components. A null value means nothing is picked yet. */
export function Toggle<T extends string>({ value, options, onChange, label }: { value: T | null; options: [T, string][]; onChange: (v: T) => void; label: string }) {
  return (
    <div role="group" aria-label={label} className="flex gap-2">
      {options.map(([v, text]) => (
        <button key={v} type="button" aria-pressed={value === v} onClick={() => onChange(v)}
          className={`h-11 flex-1 rounded border-[1.5px] border-ink text-[15px] font-semibold ${value === v ? "bg-ink text-paper" : "bg-transparent text-ink"}`}>
          {text}
        </button>
      ))}
    </div>
  );
}
