import type { NextConfig } from "next";
import { getNextSecurityHeaderRules } from "./src/server/security/headers";

const nextConfig: NextConfig = {
  output: "standalone",
  reactStrictMode: true,
  serverExternalPackages: ["node:sqlite"],
  async headers() {
    return getNextSecurityHeaderRules();
  },
};

export default nextConfig;
