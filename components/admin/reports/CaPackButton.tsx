"use client";
import { useState } from "react";
import { FileSpreadsheet } from "lucide-react";

export default function CaPackButton({ defaultMonth }: { defaultMonth: string }) {
  const [month, setMonth] = useState(defaultMonth);

  return (
    <div className="flex flex-wrap items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50/60 px-3 py-2">
      <input
        type="month"
        aria-label="CA pack month"
        value={month}
        onChange={(e) => setMonth(e.target.value)}
        className="rounded-lg border border-emerald-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-800"
      />
      <a
        href={`/api/admin/reports/v2/ca-pack?month=${encodeURIComponent(month)}`}
        className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-bold text-white shadow-sm transition hover:bg-emerald-700"
      >
        <FileSpreadsheet size={15} /> Download CA Export Pack
      </a>
    </div>
  );
}
