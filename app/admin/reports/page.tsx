"use client";

import { useState, useEffect, useCallback } from "react";
import { BarChart3, Download, RefreshCw, Banknote, Smartphone, Monitor, XCircle } from "lucide-react";
import { formatMoney } from "@/lib/format";

interface DailySummary {
  date: string;
  totalOrders: number;
  grossRevenue: number;
  cancelledOrders: number;
  cancelledValue: number;
  channels: {
    POS: { count: number; revenue: number };
    ONLINE_MOBILE: { count: number; revenue: number };
    ONLINE_WEB: { count: number; revenue: number };
  };
  payments: {
    POS_CASH: number;
    POS_UPI: number;
    POS_CARD: number;
    POS_OTHER: number;
    ONLINE_COD_COLLECTED: number;
    ONLINE_COD_PENDING: number;
  };
  expectedCashInDrawer: number;
}

interface ReportOrderRow {
  id: string;
  orderNumber: string;
  channel: string;
  customerName: string;
  customerPhone: string;
  status: string;
  paymentMethod: string;
  paymentStatus: string;
  total: number;
  createdAt: string;
}

function getTodayKolkata(): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date());
  const y = parts.find((p) => p.type === "year")?.value || "2026";
  const m = parts.find((p) => p.type === "month")?.value || "01";
  const d = parts.find((p) => p.type === "day")?.value || "01";
  return `${y}-${m}-${d}`;
}

export default function AdminDailyReportsPage() {
  const [date, setDate] = useState<string>(() => getTodayKolkata());
  const [summary, setSummary] = useState<DailySummary | null>(null);
  const [orders, setOrders] = useState<ReportOrderRow[]>([]);
  const [loading, setLoading] = useState(true);

  const loadReport = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(`/api/admin/reports/daily?date=${encodeURIComponent(date)}`);
      if (res.ok) {
        const data = await res.json();
        setSummary(data.summary);
        setOrders(data.orders || []);
      }
    } catch (e) {
      console.error("Failed to load daily report:", e);
    } finally {
      setLoading(false);
    }
  }, [date]);

  useEffect(() => {
    loadReport();
  }, [loadReport]);

  const exportCsv = () => {
    if (!orders.length) return;
    const headers = [
      "Order Number",
      "Time",
      "Channel",
      "Customer",
      "Phone",
      "Status",
      "Payment Method",
      "Payment Status",
      "Total (INR)",
    ];
    const rows = orders.map((o) => [
      o.orderNumber,
      new Date(o.createdAt).toISOString(),
      o.channel,
      `"${String(o.customerName || "").replace(/"/g, '""')}"`,
      o.customerPhone,
      o.status,
      o.paymentMethod,
      o.paymentStatus,
      (o.total / 100).toFixed(2),
    ]);
    const csv = [headers.join(","), ...rows.map((r) => r.join(","))].join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `quickcart-daily-report-${date}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const onlineCount =
    (summary?.channels.ONLINE_MOBILE.count || 0) + (summary?.channels.ONLINE_WEB.count || 0);
  const onlineRevenue =
    (summary?.channels.ONLINE_MOBILE.revenue || 0) + (summary?.channels.ONLINE_WEB.revenue || 0);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-extrabold text-slate-900 flex items-center gap-2">
            <BarChart3 className="text-orange-500" size={26} />
            Daily Settlement & Channel Report
          </h1>
          <p className="text-sm text-slate-500">
            Reconcile Walk-in POS Cash/UPI/Card and Online App COD collections for {date} (IST).
          </p>
        </div>
        <div className="flex items-center gap-2">
          <input
            type="date"
            value={date}
            onChange={(e) => setDate(e.target.value)}
            className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-medium"
          />
          <button
            onClick={loadReport}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50"
          >
            <RefreshCw size={15} />
            Refresh
          </button>
          <button
            onClick={exportCsv}
            disabled={!orders.length}
            className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-2 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
          >
            <Download size={15} />
            Export CSV
          </button>
        </div>
      </div>

      {/* Top KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
          <div className="text-xs font-bold uppercase text-slate-500">Gross Revenue</div>
          <div className="mt-1 text-2xl font-extrabold text-slate-900">
            {formatMoney(summary?.grossRevenue || 0)}
          </div>
          <div className="mt-1 text-xs text-slate-500">{summary?.totalOrders || 0} completed/active orders</div>
        </div>

        <div className="rounded-xl border border-emerald-200 bg-emerald-50/60 p-4 shadow-sm">
          <div className="text-xs font-bold uppercase text-emerald-700 flex items-center gap-1">
            <Banknote size={14} /> Expected Cash in Drawer
          </div>
          <div className="mt-1 text-2xl font-extrabold text-emerald-900">
            {formatMoney(summary?.expectedCashInDrawer || 0)}
          </div>
          <div className="mt-1 text-xs text-emerald-700">
            POS Cash + Delivered Online COD
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
          <div className="text-xs font-bold uppercase text-slate-500 flex items-center gap-1">
            <Monitor size={14} /> Walk-in POS vs <Smartphone size={14} /> Online App
          </div>
          <div className="mt-1 text-lg font-extrabold text-slate-900">
            POS: {formatMoney(summary?.channels.POS.revenue || 0)} ({summary?.channels.POS.count || 0})
          </div>
          <div className="mt-0.5 text-sm font-bold text-blue-700">
            Online: {formatMoney(onlineRevenue)} ({onlineCount})
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
          <div className="text-xs font-bold uppercase text-slate-500 flex items-center gap-1">
            <XCircle size={14} className="text-red-500" /> Cancelled / Voided
          </div>
          <div className="mt-1 text-2xl font-extrabold text-red-700">
            {summary?.cancelledOrders || 0}
          </div>
          <div className="mt-1 text-xs text-slate-500">
            Value: {formatMoney(summary?.cancelledValue || 0)}
          </div>
        </div>
      </div>

      {/* Payment Breakdown */}
      <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
        <h2 className="text-base font-bold text-slate-900 mb-3">Payment Method Settlement</h2>
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 text-sm">
          {[
            { label: "POS Cash", val: summary?.payments.POS_CASH || 0 },
            { label: "POS UPI", val: summary?.payments.POS_UPI || 0 },
            { label: "POS Card", val: summary?.payments.POS_CARD || 0 },
            { label: "POS Other", val: summary?.payments.POS_OTHER || 0 },
            { label: "Online COD (Collected)", val: summary?.payments.ONLINE_COD_COLLECTED || 0 },
            { label: "Online COD (Pending)", val: summary?.payments.ONLINE_COD_PENDING || 0 },
          ].map((item) => (
            <div key={item.label} className="rounded-lg bg-slate-50 border border-slate-200 p-3">
              <div className="text-xs font-semibold text-slate-500">{item.label}</div>
              <div className="mt-1 text-base font-extrabold text-slate-900">
                {formatMoney(item.val)}
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Orders Table */}
      <div className="rounded-xl border border-slate-200 bg-white shadow-sm overflow-hidden">
        <div className="border-b border-slate-200 px-4 py-3">
          <h2 className="text-base font-bold text-slate-900">Orders on {date}</h2>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="bg-slate-50 text-xs font-bold uppercase text-slate-500 border-b border-slate-200">
              <tr>
                <th className="px-4 py-3">Order #</th>
                <th className="px-4 py-3">Channel</th>
                <th className="px-4 py-3">Customer</th>
                <th className="px-4 py-3">Payment</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3 text-right">Total</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                <tr>
                  <td colSpan={6} className="px-4 py-8 text-center text-slate-400">
                    Loading report...
                  </td>
                </tr>
              ) : orders.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-8 text-center text-slate-400">
                    No orders recorded on {date}.
                  </td>
                </tr>
              ) : (
                orders.map((o) => (
                  <tr key={o.id} className="hover:bg-slate-50/70">
                    <td className="px-4 py-2.5 font-mono text-xs font-bold text-slate-900">
                      {o.orderNumber}
                    </td>
                    <td className="px-4 py-2.5 text-xs font-semibold">
                      <span
                        className={`px-2 py-0.5 rounded-full ${
                          o.channel === "POS"
                            ? "bg-indigo-100 text-indigo-800"
                            : "bg-blue-100 text-blue-800"
                        }`}
                      >
                        {o.channel}
                      </span>
                    </td>
                    <td className="px-4 py-2.5">
                      <div className="font-medium text-slate-900">{o.customerName}</div>
                      <div className="text-xs text-slate-500">{o.customerPhone}</div>
                    </td>
                    <td className="px-4 py-2.5 text-xs">
                      {o.paymentMethod} ({o.paymentStatus})
                    </td>
                    <td className="px-4 py-2.5 text-xs font-bold">{o.status}</td>
                    <td className="px-4 py-2.5 text-right font-bold text-slate-900">
                      {formatMoney(o.total)}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
