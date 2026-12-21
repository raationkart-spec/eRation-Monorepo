"use client";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import {
  AlertTriangle,
  BarChart3,
  Check,
  Clock,
  Copy,
  IndianRupee,
  Package,
  RefreshCw,
  ShoppingBag,
  TrendingUp,
  Users,
  Wallet,
} from "lucide-react";
import { OrderStatusBadge } from "@/components/misc";
import { AdminDashboardSkeleton } from "@/components/skeletons";
import { formatDate } from "@/lib/format";
import { formatMoneyINR, formatQtyMilli } from "@/lib/reports/format";

interface DashboardPayload {
  date: string;
  comparison: {
    today: { revenue: number; bills: number };
    yesterday: { revenue: number; bills: number };
    lastWeekSameDay: { revenue: number; bills: number };
  };
  grossProfitToday: {
    profit: number;
    costedRevenue: number;
    uncostedLines: number;
  };
  hourlySparkline: { hour: number; revenue: number; bills: number }[];
  topItems: {
    name: string;
    unit: string;
    qtyMilli: number;
    uom: string;
    revenue: number;
    profit: number | null;
  }[];
  openShifts: {
    id: string;
    terminalName: string;
    cashierName: string;
    openedAt: string;
    openingFloat: number;
    expectedCash: number;
  }[];
  receivables: { total: number; count: number };
  inventoryAlerts: {
    lowStockCount: number;
    expiringCount: number;
    lowStockItems: { id: string; name: string; unit: string; emoji: string; stockMilli: number; uom: string }[];
    expiringItems: { id: string; name: string; batchNo: string; expiryDate: string; qtyMilli: number; uom: string }[];
  };
  pendingOnlineOrders: number;
  recentOrders: {
    id: string;
    orderNumber: string;
    invoiceNumber: string | null;
    customerName: string;
    total: number;
    status: string;
    channel: string;
    createdAt: string;
  }[];
  whatsappDigestText: string;
}

function pctDelta(curr: number, prev: number): string {
  if (prev <= 0) return curr > 0 ? "+100%" : "0%";
  const pct = ((curr - prev) / prev) * 100;
  return `${pct >= 0 ? "+" : ""}${pct.toFixed(1)}%`;
}

export default function AdminDashboard() {
  const [data, setData] = useState<DashboardPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const load = useCallback(async (isManual = false) => {
    if (isManual) setRefreshing(true);
    try {
      const res = await fetch("/api/admin/dashboard", { cache: "no-store" });
      if (!res.ok) throw new Error(`Failed to load dashboard (${res.status})`);
      const json = (await res.json()) as DashboardPayload;
      setData(json);
      setError(null);
    } catch (err: any) {
      setError(err?.message ?? "Failed to load dashboard");
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const copyWhatsApp = async () => {
    if (!data?.whatsappDigestText) return;
    await navigator.clipboard.writeText(data.whatsappDigestText);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  if (loading && !data) return <AdminDashboardSkeleton />;

  if (error && !data) {
    return (
      <div className="rounded-xl border border-red-200 bg-red-50 p-6 text-sm font-semibold text-red-700">
        {error}
      </div>
    );
  }

  if (!data) return null;

  const { today, yesterday, lastWeekSameDay } = data.comparison;
  const totalCashInDrawers = data.openShifts.reduce((s, sh) => s + sh.expectedCash, 0);
  const marginPct =
    data.grossProfitToday.costedRevenue > 0
      ? ((data.grossProfitToday.profit / data.grossProfitToday.costedRevenue) * 100).toFixed(1)
      : null;

  return (
    <div className="space-y-6 tabular-nums">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-4">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-2xl font-black tracking-tight text-slate-900">Owner Dashboard</h1>
            <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-bold text-slate-600">
              {data.date} IST
            </span>
          </div>
          <p className="mt-0.5 text-xs text-slate-500">
            Server-computed sales, gross profit, drawer cash, khata &amp; stock health.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={copyWhatsApp}
            className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs font-bold text-emerald-700 transition hover:bg-emerald-100"
          >
            {copied ? <Check size={14} /> : <Copy size={14} />}
            {copied ? "Copied!" : "Copy as WhatsApp text"}
          </button>
          <Link
            href="/admin/reports/v2"
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-50"
          >
            <BarChart3 size={14} /> Reports
          </Link>
          <button
            onClick={() => load(true)}
            disabled={refreshing}
            className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-bold text-white hover:bg-slate-800 disabled:opacity-60"
          >
            <RefreshCw size={14} className={refreshing ? "animate-spin" : ""} />
            {refreshing ? "Refreshing..." : "Refresh"}
          </button>
        </div>
      </div>

      {/* Primary KPIs */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <KpiCard
          label="Today's Sales"
          value={formatMoneyINR(today.revenue)}
          sub={`${today.bills} bills · vs yest ${pctDelta(today.revenue, yesterday.revenue)} · vs last wk ${pctDelta(today.revenue, lastWeekSameDay.revenue)}`}
          icon={<IndianRupee size={18} />}
          tone="emerald"
        />
        <KpiCard
          label="Gross Profit Today"
          value={formatMoneyINR(data.grossProfitToday.profit)}
          sub={
            marginPct !== null
              ? `${marginPct}% margin${data.grossProfitToday.uncostedLines > 0 ? ` · ${data.grossProfitToday.uncostedLines} uncosted` : ""}`
              : "No costed lines today"
          }
          icon={<TrendingUp size={18} />}
          tone="blue"
        />
        <KpiCard
          label="Cash in Drawer (Open Shifts)"
          value={formatMoneyINR(totalCashInDrawers)}
          sub={`${data.openShifts.length} open shift${data.openShifts.length === 1 ? "" : "s"}`}
          icon={<Wallet size={18} />}
          tone="amber"
        />
        <KpiCard
          label="Receivables (Khata)"
          value={formatMoneyINR(data.receivables.total)}
          sub={`${data.receivables.count} part${data.receivables.count === 1 ? "y" : "ies"} owing`}
          icon={<Users size={18} />}
          tone="violet"
        />
      </div>

      {/* Operational Counters */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <MiniStat
          label="Pending Online Orders"
          value={String(data.pendingOnlineOrders)}
          icon={<ShoppingBag size={15} />}
          href="/admin/orders"
        />
        <MiniStat
          label="Low Stock Items"
          value={String(data.inventoryAlerts.lowStockCount)}
          icon={<AlertTriangle size={15} />}
          warn={data.inventoryAlerts.lowStockCount > 0}
          href="/admin/reports/v2/stock-summary?stockFilter=low"
        />
        <MiniStat
          label="Expiring in 30 Days"
          value={String(data.inventoryAlerts.expiringCount)}
          icon={<Clock size={15} />}
          warn={data.inventoryAlerts.expiringCount > 0}
        />
        <MiniStat
          label="Yesterday / Last Wk"
          value={`${formatMoneyINR(yesterday.revenue, { decimals: false })} / ${formatMoneyINR(lastWeekSameDay.revenue, { decimals: false })}`}
          icon={<Package size={15} />}
        />
      </div>

      {/* Charts + Open Shifts */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
        <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-2xs lg:col-span-2">
          <div className="mb-4 flex items-center justify-between">
            <div>
              <h2 className="text-sm font-extrabold text-slate-900">Today&apos;s Hourly Sales (IST)</h2>
              <p className="text-xs text-slate-500">00:00 to 23:00 revenue curve</p>
            </div>
            <ComparisonPills today={today.revenue} yesterday={yesterday.revenue} lastWeek={lastWeekSameDay.revenue} />
          </div>
          <HourlySparkline points={data.hourlySparkline} />
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-2xs">
          <h2 className="mb-3 text-sm font-extrabold text-slate-900">Open Shifts &amp; Drawer Cash</h2>
          {data.openShifts.length === 0 ? (
            <p className="py-10 text-center text-xs font-semibold text-slate-400">No shifts currently open.</p>
          ) : (
            <div className="space-y-2.5">
              {data.openShifts.map((s) => (
                <div key={s.id} className="rounded-lg border border-slate-100 bg-slate-50/70 p-3">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-slate-900">{s.terminalName}</span>
                    <span className="text-sm font-black text-emerald-700">{formatMoneyINR(s.expectedCash)}</span>
                  </div>
                  <div className="mt-1 flex items-center justify-between text-2xs text-slate-500">
                    <span>{s.cashierName}</span>
                    <span>Float: {formatMoneyINR(s.openingFloat)}</span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Top 10 items + Recent orders */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-2xs">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-sm font-extrabold text-slate-900">Top 10 Items Today</h2>
            <Link href="/admin/reports/v2/item-sales" className="text-xs font-bold text-orange-600 hover:underline">
              Full report →
            </Link>
          </div>
          {data.topItems.length === 0 ? (
            <p className="py-8 text-center text-xs font-semibold text-slate-400">No items sold today yet.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-100 text-2xs uppercase text-slate-400">
                    <th className="pb-2 font-bold">#</th>
                    <th className="pb-2 font-bold">Item</th>
                    <th className="pb-2 text-right font-bold">Qty</th>
                    <th className="pb-2 text-right font-bold">Revenue</th>
                    <th className="pb-2 text-right font-bold">Profit</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {data.topItems.map((item, idx) => (
                    <tr key={idx}>
                      <td className="py-2 font-bold text-slate-400">{idx + 1}</td>
                      <td className="py-2 font-semibold text-slate-800">{item.name}</td>
                      <td className="py-2 text-right text-slate-600">{formatQtyMilli(item.qtyMilli, item.uom)}</td>
                      <td className="py-2 text-right font-bold text-slate-900">{formatMoneyINR(item.revenue)}</td>
                      <td className="py-2 text-right font-semibold text-emerald-700">
                        {item.profit !== null ? formatMoneyINR(item.profit) : "—"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <div className="space-y-5">
          <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-2xs">
            <div className="mb-3 flex items-center justify-between">
              <h2 className="text-sm font-extrabold text-slate-900">Recent Orders</h2>
              <Link href="/admin/orders" className="text-xs font-bold text-orange-600 hover:underline">
                View all →
              </Link>
            </div>
            {data.recentOrders.length === 0 ? (
              <p className="py-6 text-center text-xs font-semibold text-slate-400">No orders yet.</p>
            ) : (
              <div className="divide-y divide-slate-100 text-xs">
                {data.recentOrders.map((o) => (
                  <div key={o.id} className="flex items-center justify-between py-2">
                    <div>
                      <Link href={`/admin/orders/${o.id}`} className="font-bold text-slate-900 hover:text-orange-600">
                        {o.invoiceNumber || o.orderNumber}
                      </Link>
                      <div className="text-2xs text-slate-500">
                        {o.customerName} · {formatDate(o.createdAt)}
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <OrderStatusBadge status={o.status as any} />
                      <span className="font-extrabold text-slate-900">{formatMoneyINR(o.total)}</span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {(data.inventoryAlerts.lowStockItems.length > 0 || data.inventoryAlerts.expiringItems.length > 0) && (
            <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-2xs">
              <h2 className="mb-3 text-sm font-extrabold text-slate-900">Stock &amp; Expiry Watch</h2>
              <div className="space-y-2 text-xs">
                {data.inventoryAlerts.lowStockItems.slice(0, 5).map((p) => (
                  <div key={p.id} className="flex items-center justify-between rounded-lg bg-amber-50/70 px-3 py-1.5">
                    <span className="font-semibold text-slate-800">
                      {p.emoji} {p.name}
                    </span>
                    <span className="font-bold text-amber-700">{formatQtyMilli(p.stockMilli, p.uom)}</span>
                  </div>
                ))}
                {data.inventoryAlerts.expiringItems.slice(0, 5).map((b) => (
                  <div key={b.id} className="flex items-center justify-between rounded-lg bg-rose-50/70 px-3 py-1.5">
                    <span className="font-semibold text-slate-800">
                      {b.name} <span className="text-slate-400">[{b.batchNo}]</span>
                    </span>
                    <span className="font-bold text-rose-700">Exp {b.expiryDate}</span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function KpiCard({
  label,
  value,
  sub,
  icon,
  tone,
}: {
  label: string;
  value: string;
  sub: string;
  icon: React.ReactNode;
  tone: "emerald" | "blue" | "amber" | "violet";
}) {
  const tones = {
    emerald: "bg-emerald-50 text-emerald-600",
    blue: "bg-blue-50 text-blue-600",
    amber: "bg-amber-50 text-amber-600",
    violet: "bg-violet-50 text-violet-600",
  };
  return (
    <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-2xs">
      <div className={`mb-2 inline-flex h-8 w-8 items-center justify-center rounded-lg ${tones[tone]}`}>{icon}</div>
      <div className="text-2xl font-black tracking-tight text-slate-900">{value}</div>
      <div className="text-xs font-bold text-slate-600">{label}</div>
      <div className="mt-1 text-2xs text-slate-400">{sub}</div>
    </div>
  );
}

function MiniStat({
  label,
  value,
  icon,
  warn = false,
  href,
}: {
  label: string;
  value: string;
  icon: React.ReactNode;
  warn?: boolean;
  href?: string;
}) {
  const inner = (
    <div
      className={`flex items-center justify-between rounded-xl border bg-white px-4 py-3 shadow-2xs transition ${
        warn ? "border-amber-200 bg-amber-50/40" : "border-slate-200"
      } ${href ? "hover:border-orange-300" : ""}`}
    >
      <div>
        <div className="text-2xs font-bold uppercase tracking-wide text-slate-400">{label}</div>
        <div className={`mt-0.5 text-base font-black ${warn ? "text-amber-700" : "text-slate-900"}`}>{value}</div>
      </div>
      <div className="text-slate-400">{icon}</div>
    </div>
  );
  return href ? <Link href={href}>{inner}</Link> : inner;
}

function ComparisonPills({ today, yesterday, lastWeek }: { today: number; yesterday: number; lastWeek: number }) {
  return (
    <div className="flex flex-wrap gap-2 text-2xs font-bold">
      <span className="rounded-md bg-orange-50 px-2 py-1 text-orange-700">Today {formatMoneyINR(today, { decimals: false })}</span>
      <span className="rounded-md bg-slate-100 px-2 py-1 text-slate-600">Yest {formatMoneyINR(yesterday, { decimals: false })}</span>
      <span className="rounded-md bg-slate-100 px-2 py-1 text-slate-600">Last Wk {formatMoneyINR(lastWeek, { decimals: false })}</span>
    </div>
  );
}

function HourlySparkline({ points }: { points: { hour: number; revenue: number; bills: number }[] }) {
  const max = Math.max(1, ...points.map((p) => p.revenue));
  const w = 600;
  const h = 130;
  const padX = 8;
  const padY = 12;
  const stepX = (w - padX * 2) / Math.max(1, points.length - 1);

  const coords = points.map((p, i) => {
    const x = padX + i * stepX;
    const y = h - padY - ((p.revenue / max) * (h - padY * 2));
    return { x, y, ...p };
  });

  const linePath = coords.map((c, i) => `${i === 0 ? "M" : "L"}${c.x.toFixed(1)},${c.y.toFixed(1)}`).join(" ");
  const areaPath = `${linePath} L${coords[coords.length - 1].x.toFixed(1)},${h - padY} L${coords[0].x.toFixed(1)},${h - padY} Z`;

  return (
    <div>
      <svg viewBox={`0 0 ${w} ${h}`} className="h-36 w-full overflow-visible">
        <defs>
          <linearGradient id="sparkGrad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#f97316" stopOpacity="0.28" />
            <stop offset="100%" stopColor="#f97316" stopOpacity="0.02" />
          </linearGradient>
        </defs>
        <path d={areaPath} fill="url(#sparkGrad)" />
        <path d={linePath} fill="none" stroke="#f97316" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
        {coords.map((c) => (
          <circle key={c.hour} cx={c.x} cy={c.y} r={c.revenue > 0 ? 3 : 1.5} fill={c.revenue > 0 ? "#ea580c" : "#cbd5e1"}>
            <title>{`${String(c.hour).padStart(2, "0")}:00 — ${formatMoneyINR(c.revenue)} (${c.bills} bills)`}</title>
          </circle>
        ))}
      </svg>
      <div className="mt-1 flex justify-between text-2xs font-semibold text-slate-400">
        <span>00:00</span>
        <span>06:00</span>
        <span>12:00</span>
        <span>18:00</span>
        <span>23:00</span>
      </div>
    </div>
  );
}
