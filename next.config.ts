import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  poweredByHeader: false,
  agentRules: false,
  devIndicators: false,
  allowedDevOrigins: ["127.0.0.1", "169.254.83.107"],
  async redirects() {
    // Common addresses for signing up and in. The visitor's query string (such as ?next=) is kept.
    return [
      { source: "/signup", destination: "/signin?tab=signup", permanent: true },
      { source: "/register", destination: "/signin?tab=signup", permanent: true },
      { source: "/login", destination: "/signin", permanent: true },
    ];
  },
  async headers() {
    return [
      {
        // Sandboxed preview pages have a "null" origin, so loading Mayfly's public fonts is cross-origin.
        source: "/fonts/:path*",
        headers: [{ key: "Access-Control-Allow-Origin", value: "*" }],
      },
    ];
  },
};

export default nextConfig;
