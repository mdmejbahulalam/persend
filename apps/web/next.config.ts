import type { NextConfig } from "next";

const api = process.env.API_INTERNAL_URL ?? "http://localhost:4000";

const config: NextConfig = {
  // End-to-end tests build elsewhere so they can run beside a development server.
  distDir: process.env.NEXT_DIST_DIR ?? ".next",
  transpilePackages: ["@persend/ui"],
  poweredByHeader: false,
  // The proxy cuts bodies at 10 MB by default; uploads are up to 10 MB plus multipart framing.
  experimental: { proxyClientMaxBodySize: "11mb" },
  // Same-origin API keeps session cookies first-party.
  rewrites: async () => [
    { source: "/api/:path*", destination: `${api}/api/:path*` },
    // Live updates, including the WebSocket upgrade.
    { source: "/socket.io", destination: `${api}/socket.io` },
  ],
  headers: async () => [
    {
      source: "/:path*",
      headers: [
        { key: "X-Content-Type-Options", value: "nosniff" },
        { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
        { key: "X-Frame-Options", value: "DENY" },
      ],
    },
  ],
};
export default config;
