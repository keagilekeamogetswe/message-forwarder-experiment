import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  /* config options here */
  experimental: {
    agentFeedback: true,
  },
  cacheComponents: true,
  partialPrefetching: true,
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
  async rewrites() {
    return [
      {
        source: "/wsaccess",
        destination: "http://localhost:4000/wsaccess",
      },
      {
        source: "/playground/:path*",
        destination: "http://localhost:4000/playground/:path*",
      },
    ];
  },
};

export default nextConfig;
