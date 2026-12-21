/**
 * Seller / legal identity shown on /legal/* pages (Consumer Protection
 * (E-Commerce) Rules 2020). Values come from env vars so the owner can fill
 * them in without a code change. The defaults are PLACEHOLDERS — set the
 * NEXT_PUBLIC_STORE_* variables in production before going live.
 */
const env = (key: string, fallback: string) =>
  (process.env[key] && process.env[key]!.trim()) || fallback;

export const storeInfo = {
  brandName: env("NEXT_PUBLIC_STORE_BRAND", "Semart"),
  legalName: env("NEXT_PUBLIC_STORE_LEGAL_NAME", "[Registered legal name — to be updated]"),
  address: env(
    "NEXT_PUBLIC_STORE_ADDRESS",
    "[Shop address — to be updated], Siliguri, West Bengal, India"
  ),
  phone: env("NEXT_PUBLIC_STORE_PHONE", "+91 00000 00000"),
  email: env("NEXT_PUBLIC_STORE_EMAIL", "support@semart.example"),
  fssai: env("NEXT_PUBLIC_STORE_FSSAI", "[FSSAI licence number — to be updated]"),
  gstin: env("NEXT_PUBLIC_STORE_GSTIN", ""),
  grievanceOfficer: {
    name: env("NEXT_PUBLIC_GRIEVANCE_NAME", "[Grievance Officer name — to be updated]"),
    email: env("NEXT_PUBLIC_GRIEVANCE_EMAIL", "grievance@semart.example"),
    phone: env("NEXT_PUBLIC_GRIEVANCE_PHONE", "+91 00000 00000"),
  },
  lastUpdated: "December 2026",
} as const;

export const legalLinks = [
  { href: "/legal/seller-info", label: "Seller Information" },
  { href: "/legal/privacy", label: "Privacy Policy" },
  { href: "/legal/terms", label: "Terms of Sale (COD)" },
  { href: "/legal/refunds", label: "Returns & Refunds" },
] as const;
