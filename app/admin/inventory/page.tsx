"use client";

import { useState, useEffect, useCallback } from "react";
import {
  Boxes,
  Search,
  PlusCircle,
  MinusCircle,
  RefreshCw,
  ArrowUpRight,
  ArrowDownRight,
  ScanBarcode,
  AlertTriangle,
  CheckCircle2,
} from "lucide-react";
import { formatMoney } from "@/lib/format";

interface ProductOption {
  id: string;
  name: string;
  itemCode?: string | null;
  unit: string;
  price: number;
  stockQty: number;
}

interface StockMovementRow {
  id: string;
  productId: string;
  delta: number;
  beforeQty: number;
  afterQty: number;
  type: string;
  referenceId?: string | null;
  reason?: string | null;
  createdAt: string;
  product: {
    id: string;
    name: string;
    itemCode?: string | null;
    unit: string;
    stockQty: number;
  };
  actor?: {
    id: string;
    name?: string | null;
    email?: string | null;
    role: string;
  } | null;
}

const MOVEMENT_TYPE_LABELS: Record<string, { label: string; color: string }> = {
  SALE_ONLINE: { label: "Online Sale", color: "bg-blue-100 text-blue-800" },
  SALE_POS: { label: "POS Sale", color: "bg-indigo-100 text-indigo-800" },
  CANCEL_RESTORE: { label: "Cancel Restore", color: "bg-amber-100 text-amber-800" },
  RESTOCK_PURCHASE: { label: "Restock", color: "bg-emerald-100 text-emerald-800" },
  EXCEL_IMPORT: { label: "Excel Import", color: "bg-cyan-100 text-cyan-800" },
  IMPORT_ROLLBACK: { label: "Import Rollback", color: "bg-purple-100 text-purple-800" },
  MANUAL_ADJUSTMENT: { label: "Manual Adjust", color: "bg-slate-200 text-slate-800" },
  DAMAGE_SHRINKAGE: { label: "Damage / Loss", color: "bg-red-100 text-red-800" },
};

export default function AdminInventoryLedgerPage() {
  const [movements, setMovements] = useState<StockMovementRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [filterType, setFilterType] = useState("ALL");
  const [filterQuery, setFilterQuery] = useState("");

  // Quick Stock-In / Adjustment Form
  const [productSearch, setProductSearch] = useState("");
  const [searchResults, setSearchResults] = useState<ProductOption[]>([]);
  const [selectedProduct, setSelectedProduct] = useState<ProductOption | null>(null);
  const [adjustType, setAdjustType] = useState<
    "RESTOCK_PURCHASE" | "MANUAL_ADJUSTMENT" | "DAMAGE_SHRINKAGE"
  >("RESTOCK_PURCHASE");
  const [quantityInput, setQuantityInput] = useState("");
  const [reason, setReason] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  const loadMovements = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (filterType !== "ALL") params.set("type", filterType);
      if (filterQuery.trim()) params.set("q", filterQuery.trim());
      params.set("limit", "100");

      const res = await fetch(`/api/admin/inventory/movements?${params.toString()}`);
      if (res.ok) {
        const data = await res.json();
        setMovements(data.movements || []);
      }
    } catch (e) {
      console.error("Failed to load movements:", e);
    } finally {
      setLoading(false);
    }
  }, [filterType, filterQuery]);

  useEffect(() => {
    loadMovements();
  }, [loadMovements]);

  // Search products by name or scanned barcode/itemCode
  useEffect(() => {
    const q = productSearch.trim();
    if (!q) {
      setSearchResults([]);
      return;
    }
    const timer = setTimeout(async () => {
      try {
        const res = await fetch(`/api/admin/pos/products?q=${encodeURIComponent(q)}&limit=8`);
        if (res.ok) {
          const data = await res.json();
          const list: ProductOption[] = data.products || [];
          setSearchResults(list);
          // Auto-select exact barcode / itemCode match
          const exact = list.find(
            (p) => p.itemCode && p.itemCode.toLowerCase() === q.toLowerCase()
          );
          if (exact) {
            setSelectedProduct(exact);
            setSearchResults([]);
          }
        }
      } catch {
        // ignore transient search errors
      }
    }, 180);
    return () => clearTimeout(timer);
  }, [productSearch]);

  const parsedQty = Number(quantityInput);
  const effectiveDelta =
    !Number.isInteger(parsedQty) || parsedQty === 0
      ? 0
      : adjustType === "RESTOCK_PURCHASE"
        ? Math.abs(parsedQty)
        : adjustType === "DAMAGE_SHRINKAGE"
          ? -Math.abs(parsedQty)
          : parsedQty;

  const handleAdjustSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);

    if (!selectedProduct) {
      setFeedback({ type: "err", text: "Select or scan a product first." });
      return;
    }
    if (!effectiveDelta) {
      setFeedback({ type: "err", text: "Enter a non-zero integer quantity." });
      return;
    }
    if (reason.trim().length < 2) {
      setFeedback({ type: "err", text: "Enter a short reason (e.g. Supplier invoice #42)." });
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch("/api/admin/inventory/adjust", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          productId: selectedProduct.id,
          delta: effectiveDelta,
          type: adjustType,
          reason: reason.trim(),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setFeedback({ type: "err", text: data.error || "Failed to update stock." });
      } else {
        setFeedback({
          type: "ok",
          text: `Updated "${data.product.name}": ${data.movement.beforeQty} → ${data.movement.afterQty}`,
        });
        setSelectedProduct({
          ...selectedProduct,
          stockQty: data.product.stockQty,
        });
        setQuantityInput("");
        setReason("");
        loadMovements();
      }
    } catch {
      setFeedback({ type: "err", text: "Network error while adjusting stock." });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-extrabold text-slate-900 flex items-center gap-2">
            <Boxes className="text-orange-500" size={26} />
            Inventory & Stock Ledger
          </h1>
          <p className="text-sm text-slate-500">
            Receive store stock, record damage/adjustments, and audit every online & POS stock movement.
          </p>
        </div>
        <button
          onClick={loadMovements}
          className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50"
        >
          <RefreshCw size={16} />
          Refresh Ledger
        </button>
      </div>

      {/* Quick Stock-In / Adjustment Card */}
      <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
        <h2 className="text-base font-bold text-slate-900 mb-4 flex items-center gap-2">
          <ScanBarcode size={18} className="text-orange-500" />
          Stock-In & Audited Adjustment
        </h2>

        <form onSubmit={handleAdjustSubmit} className="grid grid-cols-1 md:grid-cols-12 gap-4 items-end">
          {/* Product / Barcode Search */}
          <div className="md:col-span-4 relative">
            <label className="block text-xs font-bold text-slate-600 uppercase mb-1">
              Scan Barcode or Search Product
            </label>
            <div className="relative">
              <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={productSearch}
                onChange={(e) => setProductSearch(e.target.value)}
                placeholder="Scan EAN-13 / itemCode or type name..."
                className="w-full rounded-lg border border-slate-300 pl-9 pr-3 py-2 text-sm focus:border-orange-500 focus:outline-none"
              />
            </div>
            {searchResults.length > 0 && (
              <div className="absolute z-20 mt-1 w-full rounded-lg border border-slate-200 bg-white shadow-lg max-h-60 overflow-y-auto">
                {searchResults.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => {
                      setSelectedProduct(p);
                      setProductSearch(p.name);
                      setSearchResults([]);
                    }}
                    className="w-full px-3 py-2 text-left text-sm hover:bg-orange-50 flex items-center justify-between border-b border-slate-100 last:border-0"
                  >
                    <div>
                      <div className="font-semibold text-slate-900">{p.name}</div>
                      <div className="text-xs text-slate-500">
                        {p.unit} • {p.itemCode || "No code"} • {formatMoney(p.price)}
                      </div>
                    </div>
                    <span className="text-xs font-bold px-2 py-0.5 rounded bg-slate-100 text-slate-700">
                      Stock: {p.stockQty}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Operation Type */}
          <div className="md:col-span-3">
            <label className="block text-xs font-bold text-slate-600 uppercase mb-1">
              Movement Type
            </label>
            <select
              value={adjustType}
              onChange={(e) => setAdjustType(e.target.value as any)}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white focus:border-orange-500 focus:outline-none"
            >
              <option value="RESTOCK_PURCHASE">Restock Purchase (+)</option>
              <option value="MANUAL_ADJUSTMENT">Manual Adjustment (+/-)</option>
              <option value="DAMAGE_SHRINKAGE">Damage / Shrinkage (-)</option>
            </select>
          </div>

          {/* Quantity */}
          <div className="md:col-span-2">
            <label className="block text-xs font-bold text-slate-600 uppercase mb-1">
              {adjustType === "MANUAL_ADJUSTMENT" ? "Delta (+/-)" : "Quantity"}
            </label>
            <input
              type="number"
              value={quantityInput}
              onChange={(e) => setQuantityInput(e.target.value)}
              placeholder={adjustType === "MANUAL_ADJUSTMENT" ? "+10 or -2" : "24"}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-orange-500 focus:outline-none"
            />
          </div>

          {/* Reason */}
          <div className="md:col-span-3">
            <label className="block text-xs font-bold text-slate-600 uppercase mb-1">
              Reason / Invoice Ref *
            </label>
            <input
              type="text"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="e.g. Morning supplier delivery"
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-orange-500 focus:outline-none"
            />
          </div>

          {/* Selected Product Preview + Submit */}
          <div className="md:col-span-12 flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-100">
            <div className="text-sm text-slate-600">
              {selectedProduct ? (
                <span className="inline-flex items-center gap-2">
                  <span className="font-bold text-slate-900">{selectedProduct.name}</span>
                  <span className="text-xs px-2 py-0.5 rounded bg-slate-100 font-semibold">
                    Current: {selectedProduct.stockQty}
                  </span>
                  {effectiveDelta !== 0 && (
                    <span
                      className={`text-xs px-2 py-0.5 rounded font-bold ${
                        effectiveDelta > 0
                          ? "bg-emerald-100 text-emerald-800"
                          : "bg-red-100 text-red-800"
                      }`}
                    >
                      New: {selectedProduct.stockQty + effectiveDelta} ({effectiveDelta > 0 ? `+${effectiveDelta}` : effectiveDelta})
                    </span>
                  )}
                </span>
              ) : (
                <span className="text-slate-400">No product selected yet.</span>
              )}
            </div>

            <button
              type="submit"
              disabled={submitting || !selectedProduct || !effectiveDelta}
              className="inline-flex items-center gap-2 rounded-lg bg-orange-600 px-4 py-2 text-sm font-bold text-white hover:bg-orange-700 disabled:opacity-50"
            >
              {effectiveDelta >= 0 ? <PlusCircle size={16} /> : <MinusCircle size={16} />}
              {submitting ? "Saving..." : "Apply Stock Update"}
            </button>
          </div>
        </form>

        {feedback && (
          <div
            className={`mt-4 flex items-center gap-2 rounded-lg px-3.5 py-2.5 text-sm font-medium ${
              feedback.type === "ok"
                ? "bg-emerald-50 text-emerald-800 border border-emerald-200"
                : "bg-red-50 text-red-800 border border-red-200"
            }`}
          >
            {feedback.type === "ok" ? <CheckCircle2 size={16} /> : <AlertTriangle size={16} />}
            {feedback.text}
          </div>
        )}
      </div>

      {/* Ledger History Table */}
      <div className="rounded-xl border border-slate-200 bg-white shadow-sm overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 p-4">
          <h2 className="text-base font-bold text-slate-900">Stock Movement Audit Ledger</h2>
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="text"
              value={filterQuery}
              onChange={(e) => setFilterQuery(e.target.value)}
              placeholder="Filter product, code, reason..."
              className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm focus:border-orange-500 focus:outline-none"
            />
            <select
              value={filterType}
              onChange={(e) => setFilterType(e.target.value)}
              className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm bg-white focus:border-orange-500 focus:outline-none"
            >
              <option value="ALL">All Movements</option>
              {Object.entries(MOVEMENT_TYPE_LABELS).map(([k, v]) => (
                <option key={k} value={k}>
                  {v.label}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="bg-slate-50 text-xs font-bold uppercase text-slate-500 border-b border-slate-200">
              <tr>
                <th className="px-4 py-3">Time</th>
                <th className="px-4 py-3">Product</th>
                <th className="px-4 py-3">Type</th>
                <th className="px-4 py-3 text-right">Change</th>
                <th className="px-4 py-3 text-right">Stock (Before → After)</th>
                <th className="px-4 py-3">Reason</th>
                <th className="px-4 py-3">By</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                <tr>
                  <td colSpan={7} className="px-4 py-8 text-center text-slate-400">
                    Loading stock ledger...
                  </td>
                </tr>
              ) : movements.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-4 py-8 text-center text-slate-400">
                    No stock movements recorded yet.
                  </td>
                </tr>
              ) : (
                movements.map((m) => {
                  const meta = MOVEMENT_TYPE_LABELS[m.type] || {
                    label: m.type,
                    color: "bg-slate-100 text-slate-700",
                  };
                  return (
                    <tr key={m.id} className="hover:bg-slate-50/70">
                      <td className="px-4 py-3 whitespace-nowrap text-xs text-slate-500">
                        {new Date(m.createdAt).toLocaleString("en-IN", {
                          day: "2-digit",
                          month: "short",
                          hour: "2-digit",
                          minute: "2-digit",
                        })}
                      </td>
                      <td className="px-4 py-3">
                        <div className="font-semibold text-slate-900">{m.product.name}</div>
                        <div className="text-xs text-slate-500">
                          {m.product.itemCode || "—"} • {m.product.unit}
                        </div>
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        <span className={`inline-flex px-2 py-0.5 rounded-full text-xs font-bold ${meta.color}`}>
                          {meta.label}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-right whitespace-nowrap font-bold">
                        <span
                          className={`inline-flex items-center gap-0.5 ${
                            m.delta >= 0 ? "text-emerald-600" : "text-red-600"
                          }`}
                        >
                          {m.delta >= 0 ? <ArrowUpRight size={14} /> : <ArrowDownRight size={14} />}
                          {m.delta > 0 ? `+${m.delta}` : m.delta}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-right whitespace-nowrap text-xs font-mono text-slate-600">
                        {m.beforeQty} → <strong className="text-slate-900">{m.afterQty}</strong>
                      </td>
                      <td className="px-4 py-3 text-xs text-slate-600 max-w-xs truncate">
                        {m.reason || "—"}
                      </td>
                      <td className="px-4 py-3 text-xs text-slate-500 whitespace-nowrap">
                        {m.actor ? `${m.actor.name || m.actor.email} (${m.actor.role})` : "Customer / System"}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
