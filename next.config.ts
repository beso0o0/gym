import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  /* config options here */
  experimental: {
    agentFeedback: true,
  },
  cacheComponents: true,
  // One staff portal (owner decision): the old /admin and /trainer portals live on /staff now.
  // Temporary (307) so browsers do not cache them; the query string is passed through.
  async redirects() {
    return [
      { source: "/admin", destination: "/staff", permanent: false },
      { source: "/admin/:path*", destination: "/staff", permanent: false },
      { source: "/trainer/classes/:classId", destination: "/staff/classes/:classId", permanent: false },
      { source: "/trainer", destination: "/staff", permanent: false },
      { source: "/trainer/:path*", destination: "/staff", permanent: false },
    ];
  },
  partialPrefetching: true,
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
