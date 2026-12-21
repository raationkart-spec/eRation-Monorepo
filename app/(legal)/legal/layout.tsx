import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { legalLinks, storeInfo } from "@/lib/storeInfo";

export default function LegalLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="mx-auto min-h-screen max-w-2xl bg-white px-4 py-6 text-slate-800">
      <div className="mb-5 flex items-center justify-between border-b border-slate-100 pb-4">
        <Link
          href="/"
          className="inline-flex items-center gap-1.5 text-xs font-bold text-orange-600 hover:text-orange-700"
        >
          <ArrowLeft size={16} /> Back to Store
        </Link>
        <span className="rounded-full bg-orange-50 px-2.5 py-0.5 text-2xs font-extrabold text-orange-600">
          Updated {storeInfo.lastUpdated}
        </span>
      </div>
      {children}
      <nav
        aria-label="Legal pages"
        className="mt-10 flex flex-wrap gap-x-4 gap-y-2 border-t border-slate-100 pt-5 text-xs font-bold text-slate-500"
      >
        {legalLinks.map((l) => (
          <Link key={l.href} href={l.href} className="hover:text-orange-600">
            {l.label}
          </Link>
        ))}
        <Link href="/legal/delete-account" className="hover:text-orange-600">
          Delete Account
        </Link>
      </nav>
    </div>
  );
}
