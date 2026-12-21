import type { NextConfig } from "next";
import { withSentryConfig } from "@sentry/nextjs/config";

const cspReportOnly = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline' 'unsafe-eval' https://apis.google.com https://*.firebaseapp.com",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https://*.r2.dev https://*.cloudflarestorage.com https://*.cloudflare.com https://*.googleusercontent.com",
  "font-src 'self' data:",
  "connect-src 'self' https://*.supabase.co https://*.googleapis.com https://*.firebaseio.com https://*.r2.dev",
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "form-action 'self'",
].join("; ");

const securityHeaders = [
  {
    key: "Strict-Transport-Security",
    value: "max-age=63072000; includeSubDomains",
  },
  {
    key: "X-Frame-Options",
    value: "DENY",
  },
  {
    key: "X-Content-Type-Options",
    value: "nosniff",
  },
  {
    key: "Referrer-Policy",
    value: "strict-origin-when-cross-origin",
  },
  {
    key: "Permissions-Policy",
    value: "camera=(), microphone=(), geolocation=(self)",
  },
  {
    key: "Content-Security-Policy-Report-Only",
    value: cspReportOnly,
  },
];

// Public, non-personalised catalog reads: let the Vercel CDN absorb app/browse traffic (P6-1 load test:
// the catalog payloads are the largest responses and compete with POS sales for CPU on a busy instance).
// 15 s fresh + 60 s stale-while-revalidate; checkout re-validates price and stock server-side.
const publicCatalogCache = "public, s-maxage=15, stale-while-revalidate=60";
const PUBLIC_CATALOG_SOURCES = [
  "/api/products", "/api/products/:slug", "/api/categories", "/api/banners", "/api/bundles", "/api/flash-deals",
];

const nextConfig: NextConfig = {
  reactStrictMode: true,
  // pdfkit reads its bundled font metrics from disk; keep it out of the server bundle.
  serverExternalPackages: ["pdfkit"],
  images: {
    minimumCacheTTL: 31536000,
    remotePatterns: [
      {
        protocol: "https",
        hostname: "**.r2.dev",
      },
      {
        protocol: "https",
        hostname: "**.cloudflarestorage.com",
      },
      {
        protocol: "https",
        hostname: "**.cloudflare.com",
      },
    ],
  },
  async headers() {
    return [
      {
        source: "/(.*)",
        headers: securityHeaders,
      },
      ...PUBLIC_CATALOG_SOURCES.map((source) => ({
        source,
        headers: [{ key: "Cache-Control", value: publicCatalogCache }],
      })),
    ];
  },
};

const sentryEnabled = Boolean(process.env.SENTRY_DSN || process.env.NEXT_PUBLIC_SENTRY_DSN);
const uploadSourceMaps = Boolean(process.env.SENTRY_AUTH_TOKEN);

// Sentry wrapping (and source-map upload) only happens when explicitly configured.
export default sentryEnabled
  ? withSentryConfig(nextConfig, {
      silent: true,
      telemetry: false,
      sourcemaps: { disable: !uploadSourceMaps },
      release: { create: uploadSourceMaps, name: process.env.VERCEL_GIT_COMMIT_SHA },
    })
  : nextConfig;
