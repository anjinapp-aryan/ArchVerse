import type { NextConfig } from "next";
import { getNextSecurityHeaderRules } from "./src/server/security/headers";

const nextConfig: NextConfig = {
  ...(process.env.VERCEL !== "1" ? { output: "standalone" as const } : {}),
  reactStrictMode: true,
  // Keep the dev-only route indicator clear of the bottom-left PLAY control.
  devIndicators: {
    position: "bottom-right",
  },
  serverExternalPackages: ["postgres", "node:sqlite"],
  async headers() {
    return getNextSecurityHeaderRules();
  },
};

export default nextConfig;
