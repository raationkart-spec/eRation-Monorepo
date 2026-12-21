"use client";

import { useState, useEffect, useCallback, useMemo } from "react";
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
  X,
  TrendingUp,
  TrendingDown,
  Activity,
  ShoppingBag,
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
  SALE_ONLINE: { label: "Online Sale", color: "bg-blue-50 text-blue-700 border-blue-200" },
  SALE_POS: { label: "POS Sale", color: "bg-indigo-50 text-indigo-700 border-indigo-200" },
  CANCEL_RESTORE: { label: "Cancel Restore", color: "bg-amber-50 text-amber-700 border-amber-200" },
  RESTOCK_PURCHASE: { label: "Restock", color: "bg-emerald-50 text-emerald-700 border-emerald-200" },
  EXCEL_IMPORT: { label: "Excel Import", color: "bg-cyan-50 text-cyan-700 border-cyan-200" },
  IMPORT_ROLLBACK: { label: "Import Rollback", color: "bg-purple-50 text-purple-700 border-purple-200" },
  MANUAL_ADJUSTMENT: { label: "Manual Adjust", color: "bg-slate-100 text-slate-700 border-slate-200" },
  DAMAGE_SHRINKAGE: { label: "Damage / Loss", color: "bg-red-50 text-red-700 border-red-200" },
};

const ADJUST_TYPES: Array<{
  value: "RESTOCK_PURCHASE" | "MANUAL_ADJUSTMENT" | "DAMAGE_SHRINKAGE";
  label: string;
  hint: string;
  activeClass: string;
}> = [
  {
    value: "RESTOCK_PURCHASE",
    label: "Restock (+)",
    hint: "Add supplier / purchase stock",
    activeClass: "bg-emerald-600 text-white border-emerald-600 shadow-xs",
  },
  {
    value: "MANUAL_ADJUSTMENT",
    label: "Manual (+/-)",
    hint: "Positive or negative count fix",
    activeClass: "bg-slate-900 text-white border-slate-900 shadow-xs",
  },
  {
    value: "DAMAGE_SHRINKAGE",
    label: "Damage (-)",
    hint: "Expired / damaged / lost",
    activeClass: "bg-red-600 text-white border-red-600 shadow-xs",
  },
];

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
    if (!q || (selectedProduct && q === selectedProduct.name)) {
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
            setProductSearch(exact.name);
            setSearchResults([]);
          }
        }
      } catch {
        // ignore transient search errors
      }
    }, 180);
    return () => clearTimeout(timer);
  }, [productSearch, selectedProduct]);

  const parsedQty = Number(quantityInput);
  const effectiveDelta =
    !Number.isInteger(parsedQty) || parsedQty === 0
      ? 0
      : adjustType === "RESTOCK_PURCHASE"
        ? Math.abs(parsedQty)
        : adjustType === "DAMAGE_SHRINKAGE"
          ? -Math.abs(parsedQty)
          : parsedQty;

  const stats = useMemo(() => {
    let added = 0;
    let deducted = 0;
    let salesCount = 0;
    for (const m of movements) {
      if (m.delta > 0) added += m.delta;
      else if (m.delta < 0) deducted += Math.abs(m.delta);
      if (m.type === "SALE_POS" || m.type === "SALE_ONLINE") salesCount += 1;
    }
    return { total: movements.length, added, deducted, salesCount };
  }, [movements]);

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
      {/* Page Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-orange-50 text-orange-600 border border-orange-200/80 shadow-2xs">
            <Boxes size={22} />
          </div>
          <div>
            <h1 className="text-2xl font-black tracking-tight text-slate-900">
              Inventory &amp; Stock Ledger
            </h1>
            <p className="text-xs text-slate-500">
              Receive stock, record shrinkage/adjustments, and audit every online &amp; POS movement.
            </p>
          </div>
        </div>
        <a
          href="/admin/inventory/opening"
          className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-bold text-slate-700 shadow-2xs hover:bg-slate-50 transition"
        >
          Opening stock
        </a>
        <button
          type="button"
          onClick={loadMovements}
          className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-bold text-slate-700 shadow-2xs hover:bg-slate-50 transition"
        >
          <RefreshCw size={14} className={loading ? "animate-spin" : ""} />
          Refresh Ledger
        </button>
      </div>

      {/* Summary KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-2xs flex items-center gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-slate-100 text-slate-700">
            <Activity size={18} />
          </div>
          <div>
            <p className="text-2xs font-bold uppercase tracking-wider text-slate-400">
              Ledger Entries
            </p>
            <p className="text-lg font-black text-slate-900 tabular-nums">{stats.total}</p>
          </div>
        </div>

        <div className="rounded-xl border border-emerald-200/80 bg-emerald-50/40 p-4 shadow-2xs flex items-center gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-emerald-100 text-emerald-700">
            <TrendingUp size={18} />
          </div>
          <div>
            <p className="text-2xs font-bold uppercase tracking-wider text-emerald-700/80">
              Units Added
            </p>
            <p className="text-lg font-black text-emerald-700 tabular-nums">+{stats.added}</p>
          </div>
        </div>

        <div className="rounded-xl border border-red-200/80 bg-red-50/40 p-4 shadow-2xs flex items-center gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-red-100 text-red-600">
            <TrendingDown size={18} />
          </div>
          <div>
            <p className="text-2xs font-bold uppercase tracking-wider text-red-700/80">
              Units Deducted
            </p>
            <p className="text-lg font-black text-red-600 tabular-nums">-{stats.deducted}</p>
          </div>
        </div>

        <div className="rounded-xl border border-indigo-200/80 bg-indigo-50/40 p-4 shadow-2xs flex items-center gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-indigo-100 text-indigo-700">
            <ShoppingBag size={18} />
          </div>
          <div>
            <p className="text-2xs font-bold uppercase tracking-wider text-indigo-700/80">
              POS &amp; Online Sales
            </p>
            <p className="text-lg font-black text-indigo-700 tabular-nums">{stats.salesCount}</p>
          </div>
        </div>
      </div>

      {/* Quick Stock-In / Adjustment Card */}
      <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3.5">
          <div className="flex items-center gap-2">
            <ScanBarcode size={18} className="text-orange-500" />
            <h2 className="text-sm font-extrabold text-slate-900">
              Stock-In &amp; Audited Adjustment
            </h2>
          </div>

          {/* Segmented Operation Type Pills */}
          <div className="inline-flex flex-wrap gap-1.5 rounded-xl bg-slate-100 p-1">
            {ADJUST_TYPES.map((t) => {
              const active = adjustType === t.value;
              return (
                <button
                  key={t.value}
                  type="button"
                  title={t.hint}
                  onClick={() => setAdjustType(t.value)}
                  className={`rounded-lg px-3 py-1.5 text-xs font-bold transition ${
                    active
                      ? t.activeClass
                      : "text-slate-600 hover:text-slate-900 hover:bg-white/60"
                  }`}
                >
                  {t.label}
                </button>
              );
            })}
          </div>
        </div>

        <form onSubmit={handleAdjustSubmit} className="grid grid-cols-1 md:grid-cols-12 gap-3.5 items-end">
          {/* Product / Barcode Search */}
          <div className="md:col-span-5 relative">
            <label className="block text-2xs font-bold text-slate-500 uppercase tracking-wider mb-1.5">
              Scan Barcode or Search Product
            </label>
            <div className="relative">
              <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={productSearch}
                onChange={(e) => setProductSearch(e.target.value)}
                placeholder="Scan EAN-13 / itemCode or type product name..."
                className="w-full rounded-xl border border-slate-200 bg-slate-50/60 pl-9 pr-9 py-2.5 text-xs font-semibold text-slate-900 placeholder:text-slate-400 focus:bg-white focus:border-orange-500 focus:ring-2 focus:ring-orange-100 focus:outline-none transition"
              />
              {(productSearch || selectedProduct) && (
                <button
                  type="button"
                  onClick={() => {
                    setProductSearch("");
                    setSelectedProduct(null);
                    setSearchResults([]);
                  }}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 p-0.5 rounded"
                  title="Clear product"
                >
                  <X size={14} />
                </button>
              )}
            </div>
            {searchResults.length > 0 && (
              <div className="absolute z-20 mt-1.5 w-full rounded-xl border border-slate-200 bg-white shadow-xl max-h-64 overflow-y-auto divide-y divide-slate-100">
                {searchResults.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => {
                      setSelectedProduct(p);
                      setProductSearch(p.name);
                      setSearchResults([]);
                    }}
                    className="w-full px-3.5 py-2.5 text-left text-xs hover:bg-orange-50/80 flex items-center justify-between gap-3 transition"
                  >
                    <div className="min-w-0">
                      <div className="font-bold text-slate-900 truncate">{p.name}</div>
                      <div className="text-[11px] text-slate-500">
                        {p.unit} • {p.itemCode || "No code"} • {formatMoney(p.price)}
                      </div>
                    </div>
                    <span
                      className={`whitespace-nowrap shrink-0 text-[11px] font-bold px-2 py-0.5 rounded-full ${
                        p.stockQty <= 0
                          ? "bg-red-100 text-red-700"
                          : "bg-slate-100 text-slate-700"
                      }`}
                    >
                      Stock: {p.stockQty}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Quantity */}
          <div className="md:col-span-2">
            <label className="block text-2xs font-bold text-slate-500 uppercase tracking-wider mb-1.5">
              {adjustType === "MANUAL_ADJUSTMENT" ? "Delta (+/-)" : "Quantity"}
            </label>
            <input
              type="number"
              value={quantityInput}
              onChange={(e) => setQuantityInput(e.target.value)}
              placeholder={adjustType === "MANUAL_ADJUSTMENT" ? "+10 or -2" : "24"}
              className="w-full rounded-xl border border-slate-200 bg-slate-50/60 px-3.5 py-2.5 text-xs font-bold text-slate-900 placeholder:text-slate-400 focus:bg-white focus:border-orange-500 focus:ring-2 focus:ring-orange-100 focus:outline-none transition"
            />
          </div>

          {/* Reason */}
          <div className="md:col-span-5">
            <label className="block text-2xs font-bold text-slate-500 uppercase tracking-wider mb-1.5">
              Reason / Invoice Ref *
            </label>
            <input
              type="text"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="e.g. Morning supplier delivery / Invoice #42"
              className="w-full rounded-xl border border-slate-200 bg-slate-50/60 px-3.5 py-2.5 text-xs font-semibold text-slate-900 placeholder:text-slate-400 focus:bg-white focus:border-orange-500 focus:ring-2 focus:ring-orange-100 focus:outline-none transition"
            />
          </div>

          {/* Selected Product Preview + Submit */}
          <div className="md:col-span-12 flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-slate-100">
            <div className="text-xs text-slate-600">
              {selectedProduct ? (
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-extrabold text-slate-900">{selectedProduct.name}</span>
                  <span className="text-[11px] px-2.5 py-0.5 rounded-full bg-slate-100 text-slate-700 font-bold">
                    Current: {selectedProduct.stockQty}
                  </span>
                  {effectiveDelta !== 0 && (
                    <span
                      className={`text-[11px] px-2.5 py-0.5 rounded-full font-extrabold ${
                        effectiveDelta > 0
                          ? "bg-emerald-100 text-emerald-800"
                          : "bg-red-100 text-red-800"
                      }`}
                    >
                      New: {selectedProduct.stockQty + effectiveDelta} (
                      {effectiveDelta > 0 ? `+${effectiveDelta}` : effectiveDelta})
                    </span>
                  )}
                </div>
              ) : (
                <span className="text-slate-400">
                  Search or scan a product above to preview its stock change.
                </span>
              )}
            </div>

            <button
              type="submit"
              disabled={submitting || !selectedProduct || !effectiveDelta}
              className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-orange-500 to-amber-600 hover:from-orange-600 hover:to-amber-700 px-4 py-2.5 text-xs font-extrabold text-white shadow-sm disabled:opacity-50 transition"
            >
              {effectiveDelta >= 0 ? <PlusCircle size={15} /> : <MinusCircle size={15} />}
              {submitting ? "Saving..." : "Apply Stock Update"}
            </button>
          </div>
        </form>

        {feedback && (
          <div
            className={`flex items-center gap-2 rounded-xl px-3.5 py-2.5 text-xs font-semibold ${
              feedback.type === "ok"
                ? "bg-emerald-50 text-emerald-800 border border-emerald-200"
                : "bg-red-50 text-red-800 border border-red-200"
            }`}
          >
            {feedback.type === "ok" ? <CheckCircle2 size={15} /> : <AlertTriangle size={15} />}
            <span>{feedback.text}</span>
          </div>
        )}
      </div>

      {/* Ledger History Table */}
      <div className="rounded-2xl border border-slate-200 bg-white shadow-2xs overflow-hidden">
        <div className="border-b border-slate-200 p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-extrabold text-slate-900">
                Stock Movement Audit Ledger
              </h2>
              <p className="text-[11px] text-slate-400">
                Latest {movements.length} recorded inventory events
              </p>
            </div>

            <div className="relative w-full sm:w-72">
              <Search
                size={14}
                className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400"
              />
              <input
                type="text"
                value={filterQuery}
                onChange={(e) => setFilterQuery(e.target.value)}
                placeholder="Filter product, code, reason..."
                className="w-full rounded-xl border border-slate-200 bg-slate-50/70 pl-8 pr-3 py-2 text-xs font-medium text-slate-900 placeholder:text-slate-400 focus:bg-white focus:border-orange-500 focus:outline-none"
              />
            </div>
          </div>

          {/* Type Filter Pills */}
          <div className="no-scrollbar flex items-center gap-1.5 overflow-x-auto pb-0.5">
            <button
              type="button"
              onClick={() => setFilterType("ALL")}
              className={`whitespace-nowrap rounded-full px-3 py-1 text-[11px] font-bold border transition ${
                filterType === "ALL"
                  ? "bg-slate-900 text-white border-slate-900"
                  : "bg-white text-slate-600 border-slate-200 hover:bg-slate-50"
              }`}
            >
              All Movements
            </button>
            {Object.entries(MOVEMENT_TYPE_LABELS).map(([k, v]) => (
              <button
                key={k}
                type="button"
                onClick={() => setFilterType(k)}
                className={`whitespace-nowrap rounded-full px-3 py-1 text-[11px] font-bold border transition ${
                  filterType === k
                    ? "bg-orange-500 text-white border-orange-500"
                    : "bg-white text-slate-600 border-slate-200 hover:bg-slate-50"
                }`}
              >
                {v.label}
              </button>
            ))}
          </div>
        </div>

        <div className="max-h-[540px] overflow-auto">
          <table className="w-full text-left text-xs">
            <thead className="sticky top-0 z-10 bg-slate-50/95 backdrop-blur-xs text-[11px] font-extrabold uppercase tracking-wider text-slate-500 border-b border-slate-200">
              <tr>
                <th className="px-4 py-3">Time</th>
                <th className="px-4 py-3">Product</th>
                <th className="px-4 py-3">Type</th>
                <th className="px-4 py-3 text-right">Change</th>
                <th className="px-4 py-3 text-right">Before → After</th>
                <th className="px-4 py-3">Reason</th>
                <th className="px-4 py-3">By</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                <tr>
                  <td colSpan={7} className="px-4 py-12 text-center text-slate-400 font-medium">
                    Loading stock ledger...
                  </td>
                </tr>
              ) : movements.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-4 py-12 text-center text-slate-400 font-medium">
                    No stock movements found for the current filter.
                  </td>
                </tr>
              ) : (
                movements.map((m) => {
                  const meta = MOVEMENT_TYPE_LABELS[m.type] || {
                    label: m.type,
                    color: "bg-slate-100 text-slate-700 border-slate-200",
                  };
                  return (
                    <tr key={m.id} className="hover:bg-slate-50/80 transition">
                      <td className="px-4 py-3 whitespace-nowrap text-[11px] text-slate-500 tabular-nums">
                        {new Date(m.createdAt).toLocaleString("en-IN", {
                          day: "2-digit",
                          month: "short",
                          hour: "2-digit",
                          minute: "2-digit",
                        })}
                      </td>
                      <td className="px-4 py-3 max-w-[240px]">
                        <div className="font-bold text-slate-900 truncate">{m.product.name}</div>
                        <div className="text-[11px] text-slate-400 truncate">
                          {m.product.itemCode || "—"} • {m.product.unit}
                        </div>
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        <span
                          className={`inline-flex px-2.5 py-0.5 rounded-full text-[11px] font-bold border ${meta.color}`}
                        >
                          {meta.label}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-right whitespace-nowrap font-extrabold tabular-nums">
                        <span
                          className={`inline-flex items-center gap-0.5 ${
                            m.delta >= 0 ? "text-emerald-600" : "text-red-600"
                          }`}
                        >
                          {m.delta >= 0 ? <ArrowUpRight size={14} /> : <ArrowDownRight size={14} />}
                          {m.delta > 0 ? `+${m.delta}` : m.delta}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-right whitespace-nowrap text-[11px] font-mono text-slate-500 tabular-nums">
                        {m.beforeQty} → <strong className="text-slate-900">{m.afterQty}</strong>
                      </td>
                      <td className="px-4 py-3 text-xs text-slate-600 max-w-[220px] truncate">
                        {m.reason || "—"}
                      </td>
                      <td className="px-4 py-3 text-[11px] text-slate-500 whitespace-nowrap">
                        {m.actor ? (
                          <span>
                            {m.actor.name || m.actor.email}{" "}
                            <span className="rounded bg-slate-100 px-1.5 py-0.5 text-2xs font-bold text-slate-600">
                              {m.actor.role}
                            </span>
                          </span>
                        ) : (
                          "Customer / System"
                        )}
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
