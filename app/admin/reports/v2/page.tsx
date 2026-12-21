import Link from "next/link";
import { BarChart3, Banknote, Boxes, Users, ChevronRight } from "lucide-react";
import { listReports } from "@/lib/reports/registry";
import { istDateStr } from "@/lib/reports/ist";
import type { ReportGroup } from "@/lib/reports/types";
import CaPackButton from "@/components/admin/reports/CaPackButton";

const GROUPS: { id: ReportGroup; icon: typeof BarChart3; blurb: string }[] = [
  { id: "Sales", icon: BarChart3, blurb: "What sold, when and where" },
  { id: "Stock", icon: Boxes, blurb: "Valuation, movement and dead stock" },
  { id: "Money", icon: Banknote, blurb: "Collections and reconciliation" },
  { id: "Parties", icon: Users, blurb: "Customers, suppliers and khata" },
];

export const metadata = { title: "Reports" };

export default function ReportsHub() {
  const reports = listReports();
  const currentMonth = istDateStr(new Date()).slice(0, 7);
  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-extrabold text-slate-900">
            <BarChart3 className="text-orange-500" size={26} /> Reports
          </h1>
          <p className="text-sm text-slate-500">
            All reports use IST dates, exclude cancelled orders and export to Excel, PDF and CSV.
          </p>
        </div>
        <CaPackButton defaultMonth={currentMonth} />
      </div>
      {GROUPS.map((g) => {
        const items = reports.filter((r) => r.group === g.id);
        const Icon = g.icon;
        return (
          <section key={g.id}>
            <div className="mb-3 flex items-center gap-2">
              <Icon size={16} className="text-slate-400" />
              <h2 className="text-sm font-extrabold uppercase tracking-wider text-slate-700">{g.id}</h2>
              <span className="text-xs text-slate-400">{g.blurb}</span>
            </div>
            {items.length === 0 ? (
              <div className="rounded-xl border border-dashed border-slate-200 bg-white/60 px-4 py-6 text-sm text-slate-400">
                Coming soon
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
                {items.map((r) => (
                  <Link
                    key={r.id}
                    href={`/admin/reports/v2/${r.id}`}
                    className="group flex items-start justify-between gap-3 rounded-xl border border-slate-200 bg-white p-4 shadow-sm transition hover:border-orange-300 hover:shadow-md"
                  >
                    <div>
                      <div className="font-bold text-slate-900">{r.title}</div>
                      <p className="mt-1 text-sm text-slate-500">{r.description}</p>
                    </div>
                    <ChevronRight size={18} className="mt-0.5 shrink-0 text-slate-300 transition group-hover:text-orange-500" />
                  </Link>
                ))}
              </div>
            )}
          </section>
        );
      })}
    </div>
  );
}
