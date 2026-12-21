"use client";
import { formatMoneyINR } from "@/lib/reports/format";
import type { ReportRow } from "@/lib/reports/types";

interface AccountBlock {
  account: string;
  accountLabel: string;
  opening: number;
  inflows: ReportRow[];
  inflowSubtotal: number;
  outflows: ReportRow[];
  outflowSubtotal: number;
  categories: ReportRow[];
  closing: number;
}

function groupRows(rows: ReportRow[]): AccountBlock[] {
  const map = new Map<string, AccountBlock>();
  for (const r of rows) {
    const key = String(r.account ?? r.accountLabel ?? "COMBINED");
    if (!map.has(key)) {
      map.set(key, {
        account: key,
        accountLabel: String(r.accountLabel ?? key),
        opening: 0,
        inflows: [],
        inflowSubtotal: 0,
        outflows: [],
        outflowSubtotal: 0,
        categories: [],
        closing: 0,
      });
    }
    const b = map.get(key)!;
    const amt = Number(r.amount ?? 0);
    if (r.section === "Opening") {
      b.opening = amt;
    } else if (r.section === "Inflows") {
      if (r.isSubtotal) b.inflowSubtotal = amt;
      else b.inflows.push(r);
    } else if (r.section === "Outflows") {
      if (r.isSubtotal) b.outflowSubtotal = amt;
      else b.outflows.push(r);
    } else if (r.section === "Outflows by Category") {
      b.categories.push(r);
    } else if (r.section === "Closing") {
      b.closing = amt;
    }
  }
  return Array.from(map.values());
}

export default function StatementView({ rows }: { rows: ReportRow[] }) {
  const blocks = groupRows(rows);
  const combined = blocks.find((b) => b.account === "COMBINED") ?? blocks[0];
  const individual = blocks.filter((b) => b !== combined);

  return (
    <div className="space-y-6">
      {combined && <StatementCard block={combined} featured />}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {individual.map((b) => (
          <StatementCard key={b.account} block={b} />
        ))}
      </div>
    </div>
  );
}

function StatementCard({ block, featured = false }: { block: AccountBlock; featured?: boolean }) {
  return (
    <div
      className={`rounded-xl border bg-white p-5 shadow-sm tabular-nums ${
        featured ? "border-orange-200 ring-1 ring-orange-100" : "border-slate-200"
      }`}
    >
      <div className="mb-4 flex items-center justify-between border-b border-slate-100 pb-3">
        <h2 className="text-base font-extrabold text-slate-900">{block.accountLabel}</h2>
        <div className="text-right">
          <div className="text-2xs font-bold uppercase tracking-wide text-slate-400">Closing Balance</div>
          <div className={`text-lg font-black ${block.closing < 0 ? "text-red-600" : "text-slate-900"}`}>
            {formatMoneyINR(block.closing)}
          </div>
        </div>
      </div>

      <div className="space-y-4 text-sm">
        <div className="flex items-center justify-between rounded-lg bg-slate-50 px-3 py-2 font-semibold text-slate-700">
          <span>Opening Balance</span>
          <span>{formatMoneyINR(block.opening)}</span>
        </div>

        <div>
          <div className="mb-1.5 text-xs font-extrabold uppercase tracking-wider text-emerald-700">Inflows</div>
          {block.inflows.length === 0 ? (
            <div className="px-3 py-1 text-xs text-slate-400">No inflows</div>
          ) : (
            <div className="divide-y divide-slate-100">
              {block.inflows.map((r, i) => (
                <div key={i} className="flex items-center justify-between px-3 py-1.5 text-slate-700">
                  <span>{String(r.label)}</span>
                  <span className="font-medium text-emerald-700">+{formatMoneyINR(Number(r.amount ?? 0))}</span>
                </div>
              ))}
            </div>
          )}
          <div className="mt-1 flex items-center justify-between border-t border-slate-200 px-3 py-1.5 font-bold text-slate-900">
            <span>Total Inflows</span>
            <span className="text-emerald-700">{formatMoneyINR(block.inflowSubtotal)}</span>
          </div>
        </div>

        <div>
          <div className="mb-1.5 text-xs font-extrabold uppercase tracking-wider text-rose-700">Outflows</div>
          {block.outflows.length === 0 ? (
            <div className="px-3 py-1 text-xs text-slate-400">No outflows</div>
          ) : (
            <div className="divide-y divide-slate-100">
              {block.outflows.map((r, i) => (
                <div key={i} className="flex items-center justify-between px-3 py-1.5 text-slate-700">
                  <span>{String(r.label)}</span>
                  <span className="font-medium text-rose-700">-{formatMoneyINR(Number(r.amount ?? 0))}</span>
                </div>
              ))}
            </div>
          )}
          <div className="mt-1 flex items-center justify-between border-t border-slate-200 px-3 py-1.5 font-bold text-slate-900">
            <span>Total Outflows</span>
            <span className="text-rose-700">{formatMoneyINR(block.outflowSubtotal)}</span>
          </div>
        </div>

        {block.categories.length > 0 && (
          <div>
            <div className="mb-1.5 text-xs font-extrabold uppercase tracking-wider text-slate-500">
              Outflows by Category (Petty / Expense)
            </div>
            <div className="divide-y divide-slate-100 rounded-lg border border-slate-100 bg-slate-50/50">
              {block.categories.map((r, i) => (
                <div key={i} className="flex items-center justify-between px-3 py-1.5 text-xs text-slate-700">
                  <span className="capitalize">{String(r.label)}</span>
                  <span className="font-semibold">{formatMoneyINR(Number(r.amount ?? 0))}</span>
                </div>
              ))}
            </div>
          </div>
        )}

        <div className="flex items-center justify-between rounded-lg bg-slate-900 px-3 py-2.5 font-extrabold text-white">
          <span>Closing Balance</span>
          <span>{formatMoneyINR(block.closing)}</span>
        </div>
      </div>
    </div>
  );
}
