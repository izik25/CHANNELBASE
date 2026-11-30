/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  transpilePackages: ["@channelbase/shared"],
  // Reads its IP database from disk next to its own source, so it must stay in node_modules.
  serverExternalPackages: ["geoip-country"],
  // No separate pricing page: send ads/old links to the homepage section (not listed in the sitemap).
  async redirects() {
    return [{ source: "/pricing", destination: "/#pricing", statusCode: 301 }];
  },
  // next/image isn't used, so the image optimizer must not fetch and process images from any
  // host on the internet (it is the entry point of several Next.js RCE/DoS advisories).
  images: { unoptimized: true },
  poweredByHeader: false,
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          // Only our own pages may frame us (the checkout dialog frames /billing/complete).
          { key: "X-Frame-Options", value: "SAMEORIGIN" },
          { key: "Content-Security-Policy", value: "frame-ancestors 'self'; base-uri 'self'; object-src 'none'" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          // `payment` stays open: the PayPlus checkout iframe uses it for wallet payments.
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
        ],
      },
    ];
  },
  webpack: (config) => {
    // @channelbase/shared (like every package in this repo) uses explicit ".js"
    // extensions in its relative imports pointing at ".ts" source files — the
    // convention Node's native ESM resolver (and tsx, which apps/api and
    // apps/worker run on) requires. tsc/tsx/vitest all resolve ".js" -> ".ts"
    // automatically; webpack does not, by default, which made every page that
    // transitively imports @channelbase/shared 500 with "Module not found:
    // Can't resolve './enums.js'" instead of rendering. This teaches webpack
    // the same fallback.
    config.resolve.extensionAlias = {
      ".js": [".js", ".ts", ".tsx"],
    };
    return config;
  },
};

export default nextConfig;
