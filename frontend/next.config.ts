import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  basePath: process.env.NEXT_PUBLIC_BASE_PATH || "/sync",
  trailingSlash: true,
  skipTrailingSlashRedirect: true,
  async rewrites() {
    const backendUrl = (process.env.BACKEND_URL || "http://127.0.0.1:8004").replace(/\/+$/, "");
    return [
      {
        source: "/api/:path*",
        destination: `${backendUrl}/api/:path*`,
      },
      {
        source: "/uploads/:path*",
        destination: `${backendUrl}/uploads/:path*`,
      },
    ];
  },
};

export default nextConfig;
