"use client";

import { useCallback, useEffect, useState } from "react";
import { CalendarClock, AlertTriangle, RotateCcw, Trash2, RefreshCw } from "lucide-react";

type BucketKey = "expired" | "le7d" | "le30d" | "le60d";

interface ExpiryBatchItem {
  id: string;
  productId: string;
  productName: string;
  itemCode: string | null;
  uom: string;
  isLoose: boolean;
  batchNo: string;
  expiryDate: string;
  daysUntilExpiry: number;
  qtyMilli: number;
  costPrice: number;
  mrp: number;
  valuePaise: number;
  bucket: BucketKey;
  hasPurchaseLink: boolean;
  supplierName: string | null;
}

interface BucketSummary {
  key: BucketKey;
  label: string;
  count: number;
  totalQtyMilli: number;
  totalValuePaise: number;
  items: ExpiryBatchItem[];
}

function formatQty(milli: number, uom: string, isLoose: boolean): string {
  const val = milli / 1000;
  return `${isLoose ? val.toFixed(3).replace(/\.?0+$/, "") : val} ${uom}`;
}

function formatRupees(paise: number): string {
  return `₹${(paise / 100).toFixed(2)}`;
}

const BUCKET_STYLES: Record<BucketKey, { border: string; bg: string; text: string }> = {
  expired: { border: "border-red-300", bg: "bg-red-50", text: "text-red-700" },
  le7d: { border: "border-orange-300", bg: "bg-orange-50", text: "text-orange-700" },
  le30d: { border: "border-amber-300", bg: "bg-amber-50", text: "text-amber-700" },
  le60d: { border: "border-slate-200", bg: "bg-white", text: "text-slate-700" },
};

export default function ExpiryDashboardPage() {
  const [buckets, setBuckets] = useState<Record<BucketKey, BucketSummary> | null>(null);
  const [activeBucket, setActiveBucket] = useState<BucketKey>("expired");
  const [loading, setLoading] = useState(true);
  const [busyBatchId, setBusyBatchId] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadBuckets = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/admin/expiry");
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Failed to load expiry data");
        return;
      }
      setBuckets(data.buckets);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadBuckets();
  }, [loadBuckets]);

  const handleMarkDamaged = async (item: ExpiryBatchItem) => {
    setBusyBatchId(item.id);
    setMessage(null);
    setError(null);
    try {
      const res = await fetch(`/api/admin/expiry/${item.id}/damage`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          reason: `Expired/damaged batch ${item.batchNo}`,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Failed to mark damaged");
        return;
      }
      setMessage(`Marked batch ${item.batchNo} (${item.productName}) as damaged.`);
      await loadBuckets();
    } finally {
      setBusyBatchId(null);
    }
  };

  const handleReturnToSupplier = async (item: ExpiryBatchItem) => {
    setBusyBatchId(item.id);
    setMessage(null);
    setError(null);
    try {
      const res = await fetch(`/api/admin/expiry/${item.id}/return`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          note: `Expiry return for batch ${item.batchNo}`,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Failed to create supplier return");
        return;
      }
      setMessage(
        data.purchaseReturnId
          ? `Draft PurchaseReturn created (#${data.purchaseReturnId.slice(-6)}) for ${item.productName}.`
          : `Marked ${item.productName} batch ${item.batchNo} for supplier return.`
      );
      await loadBuckets();
    } finally {
      setBusyBatchId(null);
    }
  };

  const bucketOrder: BucketKey[] = ["expired", "le7d", "le30d", "le60d"];
  const currentBucket = buckets?.[activeBucket];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-extrabold text-slate-900 flex items-center gap-2">
            <CalendarClock className="text-orange-500" /> Batch & Expiry Dashboard
          </h1>
          <p className="text-sm text-slate-500 mt-1">
            Monitor expiring batches by window, value at batch cost, and write off or return stock.
          </p>
        </div>
        <button
          onClick={loadBuckets}
          className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm font-bold text-slate-700 hover:bg-slate-50"
        >
          <RefreshCw size={16} /> Refresh
        </button>
      </div>

      {message && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-semibold text-emerald-800">
          {message}
        </div>
      )}
      {error && (
        <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-semibold text-red-700 flex items-center gap-2">
          <AlertTriangle size={16} /> {error}
        </div>
      )}

      {/* Bucket Summary Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {bucketOrder.map((key) => {
          const b = buckets?.[key];
          const style = BUCKET_STYLES[key];
          const selected = activeBucket === key;
          return (
            <button
              key={key}
              onClick={() => setActiveBucket(key)}
              className={`text-left rounded-2xl border-2 p-4 transition ${style.border} ${style.bg} ${
                selected ? "ring-2 ring-orange-500 ring-offset-1" : ""
              }`}
            >
              <div className={`text-xs font-extrabold uppercase tracking-wider ${style.text}`}>
                {b?.label || key}
              </div>
              <div className="mt-2 flex items-baseline justify-between">
                <span className="text-2xl font-extrabold text-slate-900">
                  {b ? formatRupees(b.totalValuePaise) : "₹0.00"}
                </span>
                <span className="text-xs font-bold text-slate-500">
                  {b?.count ?? 0} batches
                </span>
              </div>
              <div className="mt-1 text-xs font-mono text-slate-600">
                Total Qty: {b ? (b.totalQtyMilli / 1000).toFixed(2) : "0"} units
              </div>
            </button>
          );
        })}
      </div>

      {/* Bucket Items Table */}
      <div className="rounded-2xl border border-slate-200 bg-white overflow-hidden shadow-xs">
        <div className="border-b border-slate-200 bg-slate-50 px-4 py-3 flex items-center justify-between">
          <h2 className="text-sm font-extrabold text-slate-800">
            {currentBucket?.label || "Batches"} ({currentBucket?.count ?? 0})
          </h2>
        </div>
        <table className="w-full text-left text-sm">
          <thead className="bg-slate-50 text-xs font-bold uppercase text-slate-500 border-b border-slate-200">
            <tr>
              <th className="px-4 py-3">Product</th>
              <th className="px-4 py-3">Batch No</th>
              <th className="px-4 py-3">Expiry</th>
              <th className="px-4 py-3 text-right">Qty</th>
              <th className="px-4 py-3 text-right">Cost Value</th>
              <th className="px-4 py-3 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {loading ? (
              <tr>
                <td colSpan={6} className="px-4 py-8 text-center text-slate-400">
                  Loading batches...
                </td>
              </tr>
            ) : !currentBucket || currentBucket.items.length === 0 ? (
              <tr>
                <td colSpan={6} className="px-4 py-8 text-center text-slate-400">
                  No batches in this expiry window.
                </td>
              </tr>
            ) : (
              currentBucket.items.map((item) => (
                <tr key={item.id} className="hover:bg-slate-50">
                  <td className="px-4 py-3">
                    <div className="font-bold text-slate-900">{item.productName}</div>
                    <div className="text-xs text-slate-500">
                      {item.itemCode || "No SKU"}
                      {item.supplierName ? ` • Supplier: ${item.supplierName}` : ""}
                    </div>
                  </td>
                  <td className="px-4 py-3 font-mono font-semibold text-slate-700">
                    {item.batchNo}
                  </td>
                  <td className="px-4 py-3">
                    <div className="font-mono font-bold text-slate-900">{item.expiryDate}</div>
                    <div
                      className={`text-xs font-bold ${
                        item.daysUntilExpiry < 0 ? "text-red-600" : "text-amber-700"
                      }`}
                    >
                      {item.daysUntilExpiry < 0
                        ? `${Math.abs(item.daysUntilExpiry)}d overdue`
                        : `${item.daysUntilExpiry}d left`}
                    </div>
                  </td>
                  <td className="px-4 py-3 text-right font-mono font-bold">
                    {formatQty(item.qtyMilli, item.uom, item.isLoose)}
                  </td>
                  <td className="px-4 py-3 text-right font-mono font-bold text-slate-900">
                    {formatRupees(item.valuePaise)}
                  </td>
                  <td className="px-4 py-3 text-right">
                    <div className="inline-flex items-center gap-2">
                      <button
                        disabled={busyBatchId === item.id}
                        onClick={() => handleMarkDamaged(item)}
                        className="inline-flex items-center gap-1 rounded-lg bg-red-50 border border-red-200 px-2.5 py-1.5 text-xs font-bold text-red-700 hover:bg-red-100 disabled:opacity-50"
                      >
                        <Trash2 size={13} /> Mark Damaged
                      </button>
                      <button
                        disabled={busyBatchId === item.id}
                        onClick={() => handleReturnToSupplier(item)}
                        className="inline-flex items-center gap-1 rounded-lg bg-slate-100 border border-slate-200 px-2.5 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-200 disabled:opacity-50"
                      >
                        <RotateCcw size={13} /> Return to Supplier
                      </button>
                    </div>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
