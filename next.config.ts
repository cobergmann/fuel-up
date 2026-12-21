import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  env: {
    // Vercel sets VERCEL_ENV at build time: production, preview or development.
    NEXT_PUBLIC_APP_ENV: process.env.VERCEL_ENV ?? "development",
  },
};

export default nextConfig;
