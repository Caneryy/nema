import type { NextConfig } from "next";

// Fail closed: the Playwright mock bridge must never ship in a production build.
if (process.env.NEXT_PUBLIC_E2E_MOCKS === "true" && process.env.NODE_ENV === "production") {
  throw new Error("NEXT_PUBLIC_E2E_MOCKS cannot be enabled for production builds");
}

const nextConfig: NextConfig = {
  /* config options here */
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
};

export default nextConfig;
