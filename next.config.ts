import type { NextConfig } from "next";
import { getNextSecurityHeaderRules } from "./src/server/security/headers";

const nextConfig: NextConfig = {
  ...(process.env.VERCEL !== "1" ? { output: "standalone" as const } : {}),
  reactStrictMode: true,
  serverExternalPackages: ["postgres", "node:sqlite"],
  async headers() {
    return getNextSecurityHeaderRules();
  },
};

export default nextConfig;
