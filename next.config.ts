import os from "node:os";
import type { NextConfig } from "next";

// Next 16 blocks dev-only resources (including /_next/hmr) from origins other than
// localhost unless they are explicitly allowlisted. When the dev server binds
// 0.0.0.0 (LAN access) or is opened via 127.0.0.1, that block also prevents the
// client from hydrating, so allow the loopback and current LAN addresses.
function devOrigins(): string[] {
  const origins = new Set<string>(["localhost", "127.0.0.1", "::1"]);
  for (const entries of Object.values(os.networkInterfaces())) {
    for (const entry of entries ?? []) {
      if (entry.family === "IPv4" && !entry.internal) origins.add(entry.address);
    }
  }
  return Array.from(origins);
}

const nextConfig: NextConfig = {
  allowedDevOrigins: devOrigins(),
  experimental: {
    staleTimes: { dynamic: 30, static: 180 },
  },
  images: {
    unoptimized: true,
  },
  async redirects() {
    // /system was replaced by /settings in VintageFolio.
    return [{ source: '/system', destination: '/settings', permanent: true }];
  },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
