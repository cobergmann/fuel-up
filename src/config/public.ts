/**
 * PUBLIC configuration, committed on purpose. Everything here ships to every browser.
 *
 * THIS REPOSITORY IS PUBLIC. Never put a secret here: no Google server key, no Supabase
 * service role / secret key, no database password. Those go in Vercel → Settings →
 * Environment Variables (see .env.example).
 *
 * Preview deployments and local dev use the dev Supabase project; only Vercel Production
 * uses the prod project and live Google.
 */
type PublicConfig = {
  supabaseUrl: string;
  /** Supabase anon / publishable key. Safe to publish: row-level security guards the data. */
  supabaseAnonKey: string;
  /** Google browser key for Places Autocomplete. Restrict it to your domains and to Places API (New) first. */
  googlePlacesKey: string;
};

const dev: PublicConfig = {
  supabaseUrl: "",
  supabaseAnonKey: "",
  googlePlacesKey: "", // unused: dev mocks Google
};

const prod: PublicConfig = {
  supabaseUrl: "",
  supabaseAnonKey: "",
  googlePlacesKey: "",
};

export const APP_ENV = (process.env.NEXT_PUBLIC_APP_ENV ?? "development") as "development" | "preview" | "production";

export const publicConfig: PublicConfig = APP_ENV === "production" ? prod : dev;
