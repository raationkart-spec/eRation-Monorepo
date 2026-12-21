"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Barcode,
  CheckCircle2,
  ClipboardCheck,
  Plus,
  Search,
  Trash2,
  AlertTriangle,
  ArrowLeft,
  Calculator,
  XCircle,
} from "lucide-react";

type AuditScope = "ALL" | "CATEGORY" | "RACK";
type AuditStatus = "DRAFT" | "COUNTING" | "REVIEW" | "APPLIED" | "CANCELLED";

interface AuditSummaryRow {
  id: string;
  title: string | null;
  scope: AuditScope;
  scopeValue: string | null;
  status: AuditStatus;
  createdAt: string;
  appliedAt: string | null;
  createdBy?: { name: string | null; email: string | null } | null;
  _count?: { lines: number };
}

interface AuditLine {
  id: string;
  productId: string;
  systemQtyMilliAtCount: number;
  countedQtyMilli: number;
  deltaMilli: number;
  unitCostPaise: number;
  variancePaise: number;
  absVariancePaise: number;
  countedAt: string;
  countedBy?: { name: string | null; email: string | null } | null;
  product: {
    id: string;
    name: string;
    itemCode: string | null;
    barcode: string | null;
    unit: string;
    uom: string;
    isLoose: boolean;
    qtyStepMilli: number;
    stockMilli: number;
    avgCost: number | null;
    costPrice: number | null;
    price: number;
  };
}

interface AuditDetail extends AuditSummaryRow {
  lines: AuditLine[];
  reviewLines: AuditLine[];
  summary: {
    totalLines: number;
    discrepancyCount: number;
    gainPaise: number;
    lossPaise: number;
    netVariancePaise: number;
  };
}

interface CategoryItem {
  slug: string;
  name: string;
}

interface ProductSearchItem {
  id: string;
  name: string;
  itemCode: string | null;
  barcode: string | null;
  unit: string;
  uom: string;
  isLoose: boolean;
  stockMilli: number;
}

function formatQty(milli: number, uom: string, isLoose: boolean): string {
  const val = milli / 1000;
  if (!isLoose && milli % 1000 === 0) {
    return `${val} ${uom}`;
  }
  return `${val.toFixed(3).replace(/\.?0+$/, "")} ${uom}`;
}

function formatRupees(paise: number): string {
  const sign = paise < 0 ? "-" : "";
  return `${sign}₹${(Math.abs(paise) / 100).toFixed(2)}`;
}

const STATUS_BADGE: Record<AuditStatus, string> = {
  DRAFT: "bg-slate-100 text-slate-700",
  COUNTING: "bg-amber-100 text-amber-800",
  REVIEW: "bg-blue-100 text-blue-800",
  APPLIED: "bg-emerald-100 text-emerald-800",
  CANCELLED: "bg-red-100 text-red-700",
};

export default function StockAuditPage() {
  const [audits, setAudits] = useState<AuditSummaryRow[]>([]);
  const [categories, setCategories] = useState<CategoryItem[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [audit, setAudit] = useState<AuditDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState<"count" | "review">("count");

  // Create form
  const [showCreate, setShowCreate] = useState(false);
  const [newTitle, setNewTitle] = useState("");
  const [newScope, setNewScope] = useState<AuditScope>("ALL");
  const [newScopeValue, setNewScopeValue] = useState("");
  const [creating, setCreating] = useState(false);

  // Scanner & counting state
  const [scanInput, setScanInput] = useState("");
  const [scanning, setScanning] = useState(false);
  const [scanError, setScanError] = useState<string | null>(null);
  const [lastLineId, setLastLineId] = useState<string | null>(null);
  const scanRef = useRef<HTMLInputElement>(null);

  // Product search fallback
  const [searchQuery, setSearchQuery] = useState("");
  const [searchResults, setSearchResults] = useState<ProductSearchItem[]>([]);

  // Loose-item keypad modal
  const [keypadLine, setKeypadLine] = useState<AuditLine | null>(null);
  const [keypadValue, setKeypadValue] = useState("");

  // Confirm apply modal
  const [confirmApplyOpen, setConfirmApplyOpen] = useState(false);
  const [applying, setApplying] = useState(false);
  const [actionMsg, setActionMsg] = useState<string | null>(null);

  const fetchAudits = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/admin/stock-audits");
      if (res.ok) {
        const data = await res.json();
        setAudits(data.audits || []);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  const fetchAuditDetail = useCallback(async (id: string) => {
    const res = await fetch(`/api/admin/stock-audits/${id}`);
    if (res.ok) {
      const data = await res.json();
      setAudit(data.audit);
    }
  }, []);

  useEffect(() => {
    fetchAudits();
    fetch("/api/admin/categories")
      .then((r) => (r.ok ? r.json() : { categories: [] }))
      .then((d) => setCategories(d.categories || d || []))
      .catch(() => {});
  }, [fetchAudits]);

  useEffect(() => {
    if (selectedId) {
      fetchAuditDetail(selectedId);
    } else {
      setAudit(null);
    }
  }, [selectedId, fetchAuditDetail]);

  useEffect(() => {
    if (selectedId && tab === "count" && audit?.status !== "APPLIED" && audit?.status !== "CANCELLED") {
      setTimeout(() => scanRef.current?.focus(), 50);
    }
  }, [selectedId, tab, audit?.status]);

  // Debounced product search
  useEffect(() => {
    const q = searchQuery.trim();
    if (q.length < 2) {
      setSearchResults([]);
      return;
    }
    const timer = setTimeout(async () => {
      try {
        const res = await fetch(`/api/products?q=${encodeURIComponent(q)}&limit=8`);
        if (res.ok) {
          const data = await res.json();
          setSearchResults(data.products || data.items || []);
        }
      } catch {
        setSearchResults([]);
      }
    }, 200);
    return () => clearTimeout(timer);
  }, [searchQuery]);

  const handleCreateAudit = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreating(true);
    setScanError(null);
    try {
      const res = await fetch("/api/admin/stock-audits", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: newTitle.trim() || undefined,
          scope: newScope,
          scopeValue: newScope === "ALL" ? null : newScopeValue.trim(),
          status: "COUNTING",
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setScanError(data.error || "Failed to create audit");
        return;
      }
      setShowCreate(false);
      setNewTitle("");
      setNewScopeValue("");
      await fetchAudits();
      setSelectedId(data.audit.id);
      setTab("count");
    } finally {
      setCreating(false);
    }
  };

  const submitCount = async (payload: {
    barcode?: string;
    productId?: string;
    countedQtyMilli?: number;
    incrementQtyMilli?: number;
    mode?: "set" | "add";
  }) => {
    if (!selectedId) return;
    setScanning(true);
    setScanError(null);
    try {
      const res = await fetch(`/api/admin/stock-audits/${selectedId}/count`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) {
        setScanError(data.error || "Failed to record count");
        return;
      }
      setLastLineId(data.line.id);
      await fetchAuditDetail(selectedId);
    } finally {
      setScanning(false);
      scanRef.current?.focus();
    }
  };

  const handleScanSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const code = scanInput.trim();
    if (!code || scanning) return;
    setScanInput("");
    await submitCount({ barcode: code, mode: "add" });
  };

  const openKeypad = (line: AuditLine) => {
    setKeypadLine(line);
    setKeypadValue((line.countedQtyMilli / 1000).toString());
  };

  const handleKeypadSubmit = async () => {
    if (!keypadLine) return;
    const numeric = Number(keypadValue);
    if (!Number.isFinite(numeric) || numeric < 0) return;
    const milli = Math.round(numeric * 1000);
    setKeypadLine(null);
    await submitCount({
      productId: keypadLine.productId,
      countedQtyMilli: milli,
      mode: "set",
    });
  };

  const handleMoveToReview = async () => {
    if (!selectedId) return;
    await fetch(`/api/admin/stock-audits/${selectedId}/review`, { method: "POST" });
    await fetchAuditDetail(selectedId);
    setTab("review");
  };

  const handleApplyAudit = async () => {
    if (!selectedId) return;
    setApplying(true);
    try {
      const res = await fetch(`/api/admin/stock-audits/${selectedId}/apply`, {
        method: "POST",
      });
      const data = await res.json();
      if (!res.ok) {
        setScanError(data.error || "Failed to apply audit");
        return;
      }
      setConfirmApplyOpen(false);
      setActionMsg(
        data.alreadyApplied
          ? "Audit was already applied."
          : `Applied ${data.adjustedLines} stock adjustments.`
      );
      await fetchAuditDetail(selectedId);
      await fetchAudits();
    } finally {
      setApplying(false);
    }
  };

  const handleCancelAudit = async () => {
    if (!selectedId) return;
    const res = await fetch(`/api/admin/stock-audits/${selectedId}/cancel`, {
      method: "POST",
    });
    if (res.ok) {
      await fetchAuditDetail(selectedId);
      await fetchAudits();
    }
  };

  const lastScannedLine = useMemo(() => {
    if (!audit) return null;
    return audit.lines.find((l) => l.id === lastLineId) || audit.lines[0] || null;
  }, [audit, lastLineId]);

  const isEditable = audit && audit.status !== "APPLIED" && audit.status !== "CANCELLED";

  if (!selectedId || !audit) {
    return (
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="text-2xl font-extrabold text-slate-900 flex items-center gap-2">
              <ClipboardCheck className="text-orange-500" /> Stock Take & Physical Audit
            </h1>
            <p className="text-sm text-slate-500 mt-1">
              Scan shelves to count physical inventory. System stock is snapshotted at count time so ongoing sales are preserved.
            </p>
          </div>
          <button
            onClick={() => setShowCreate(true)}
            className="inline-flex items-center gap-2 rounded-xl bg-orange-600 px-4 py-2.5 text-sm font-bold text-white shadow-sm hover:bg-orange-700 transition"
          >
            <Plus size={18} /> New Stock Audit
          </button>
        </div>

        {showCreate && (
          <form
            onSubmit={handleCreateAudit}
            className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs space-y-4"
          >
            <h2 className="text-base font-bold text-slate-900">Start New Audit Session</h2>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div>
                <label className="block text-xs font-bold text-slate-600 mb-1">
                  Audit Name (Optional)
                </label>
                <input
                  type="text"
                  value={newTitle}
                  onChange={(e) => setNewTitle(e.target.value)}
                  placeholder="e.g. Monthly Grocery Count"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-600 mb-1">
                  Scope
                </label>
                <select
                  value={newScope}
                  onChange={(e) => {
                    setNewScope(e.target.value as AuditScope);
                    setNewScopeValue("");
                  }}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white"
                >
                  <option value="ALL">All Store Items</option>
                  <option value="CATEGORY">By Category</option>
                  <option value="RACK">By Rack / Location</option>
                </select>
              </div>
              {newScope === "CATEGORY" && (
                <div>
                  <label className="block text-xs font-bold text-slate-600 mb-1">
                    Category
                  </label>
                  <select
                    required
                    value={newScopeValue}
                    onChange={(e) => setNewScopeValue(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white"
                  >
                    <option value="">Select category...</option>
                    {categories.map((c) => (
                      <option key={c.slug} value={c.slug}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </div>
              )}
              {newScope === "RACK" && (
                <div>
                  <label className="block text-xs font-bold text-slate-600 mb-1">
                    Rack Code
                  </label>
                  <input
                    required
                    type="text"
                    value={newScopeValue}
                    onChange={(e) => setNewScopeValue(e.target.value)}
                    placeholder="e.g. A1, Beverages-2"
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
              )}
            </div>
            {scanError && (
              <p className="text-sm font-semibold text-red-600">{scanError}</p>
            )}
            <div className="flex items-center gap-3">
              <button
                type="submit"
                disabled={creating}
                className="rounded-lg bg-orange-600 px-4 py-2 text-sm font-bold text-white hover:bg-orange-700 disabled:opacity-50"
              >
                {creating ? "Starting..." : "Start Counting"}
              </button>
              <button
                type="button"
                onClick={() => setShowCreate(false)}
                className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-semibold text-slate-600 hover:bg-slate-50"
              >
                Cancel
              </button>
            </div>
          </form>
        )}

        <div className="rounded-2xl border border-slate-200 bg-white overflow-hidden shadow-xs">
          <table className="w-full text-left text-sm">
            <thead className="bg-slate-50 text-xs font-bold uppercase text-slate-500 border-b border-slate-200">
              <tr>
                <th className="px-4 py-3">Audit</th>
                <th className="px-4 py-3">Scope</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3">Items Counted</th>
                <th className="px-4 py-3">Created</th>
                <th className="px-4 py-3 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                <tr>
                  <td colSpan={6} className="px-4 py-8 text-center text-slate-400">
                    Loading audits...
                  </td>
                </tr>
              ) : audits.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-8 text-center text-slate-400">
                    No stock audits yet. Click &quot;New Stock Audit&quot; to begin.
                  </td>
                </tr>
              ) : (
                audits.map((a) => (
                  <tr key={a.id} className="hover:bg-slate-50">
                    <td className="px-4 py-3 font-semibold text-slate-900">
                      {a.title || `Audit #${a.id.slice(-6)}`}
                    </td>
                    <td className="px-4 py-3 text-slate-600">
                      {a.scope}
                      {a.scopeValue ? `: ${a.scopeValue}` : ""}
                    </td>
                    <td className="px-4 py-3">
                      <span
                        className={`inline-block rounded-full px-2.5 py-0.5 text-xs font-bold ${STATUS_BADGE[a.status]}`}
                      >
                        {a.status}
                      </span>
                    </td>
                    <td className="px-4 py-3 font-mono font-semibold">
                      {a._count?.lines ?? 0}
                    </td>
                    <td className="px-4 py-3 text-slate-500">
                      {new Date(a.createdAt).toLocaleString("en-IN")}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <button
                        onClick={() => {
                          setSelectedId(a.id);
                          setTab(a.status === "REVIEW" || a.status === "APPLIED" ? "review" : "count");
                        }}
                        className="rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-bold text-white hover:bg-slate-800"
                      >
                        Open
                      </button>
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

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <button
            onClick={() => {
              setSelectedId(null);
              setActionMsg(null);
              setScanError(null);
            }}
            className="rounded-lg border border-slate-200 bg-white p-2 text-slate-600 hover:bg-slate-50"
          >
            <ArrowLeft size={18} />
          </button>
          <div>
            <div className="flex items-center gap-2.5">
              <h1 className="text-xl font-extrabold text-slate-900">
                {audit.title || `Audit #${audit.id.slice(-6)}`}
              </h1>
              <span
                className={`rounded-full px-2.5 py-0.5 text-xs font-bold ${STATUS_BADGE[audit.status]}`}
              >
                {audit.status}
              </span>
            </div>
            <p className="text-xs text-slate-500 mt-0.5">
              Scope: {audit.scope}
              {audit.scopeValue ? ` (${audit.scopeValue})` : ""} • {audit.summary.totalLines} items counted
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <div className="inline-flex rounded-xl bg-slate-200/70 p-1">
            <button
              onClick={() => setTab("count")}
              className={`rounded-lg px-3.5 py-1.5 text-xs font-bold transition ${
                tab === "count" ? "bg-white text-slate-900 shadow-xs" : "text-slate-600"
              }`}
            >
              Scan & Count
            </button>
            <button
              onClick={() => setTab("review")}
              className={`rounded-lg px-3.5 py-1.5 text-xs font-bold transition ${
                tab === "review" ? "bg-white text-slate-900 shadow-xs" : "text-slate-600"
              }`}
            >
              Review Variance ({audit.summary.discrepancyCount})
            </button>
          </div>

          {isEditable && (
            <>
              <button
                onClick={handleMoveToReview}
                className="rounded-xl border border-blue-200 bg-blue-50 px-3.5 py-2 text-xs font-bold text-blue-700 hover:bg-blue-100"
              >
                Review
              </button>
              <button
                onClick={() => setConfirmApplyOpen(true)}
                className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-bold text-white hover:bg-emerald-700 shadow-xs"
              >
                <CheckCircle2 size={15} /> Apply Adjustments
              </button>
              <button
                onClick={handleCancelAudit}
                className="inline-flex items-center gap-1 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs font-bold text-red-700 hover:bg-red-100"
              >
                <XCircle size={15} /> Cancel
              </button>
            </>
          )}
        </div>
      </div>

      {actionMsg && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-semibold text-emerald-800">
          {actionMsg}
        </div>
      )}

      {scanError && (
        <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-semibold text-red-700 flex items-center gap-2">
          <AlertTriangle size={16} /> {scanError}
        </div>
      )}

      {tab === "count" ? (
        <div className="space-y-5">
          {/* Scan-first input */}
          {isEditable && (
            <div className="rounded-2xl border-2 border-orange-200 bg-white p-5 shadow-xs space-y-4">
              <form onSubmit={handleScanSubmit} className="flex flex-col sm:flex-row gap-3">
                <div className="relative flex-1">
                  <Barcode
                    size={22}
                    className="absolute left-4 top-1/2 -translate-y-1/2 text-orange-500"
                  />
                  <input
                    ref={scanRef}
                    type="text"
                    value={scanInput}
                    onChange={(e) => setScanInput(e.target.value)}
                    placeholder="Scan barcode or item code and press Enter..."
                    className="w-full rounded-xl border-2 border-slate-200 bg-slate-50 pl-12 pr-4 py-4 text-lg font-bold text-slate-900 focus:border-orange-500 focus:bg-white focus:outline-none"
                  />
                </div>
                <button
                  type="submit"
                  disabled={scanning || !scanInput.trim()}
                  className="rounded-xl bg-orange-600 px-6 py-4 text-base font-extrabold text-white hover:bg-orange-700 disabled:opacity-50"
                >
                  {scanning ? "Adding..." : "+1 Scan"}
                </button>
              </form>

              {/* Manual search fallback */}
              <div className="relative">
                <div className="flex items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
                  <Search size={16} className="text-slate-400" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Or search product by name to add count..."
                    className="w-full bg-transparent text-sm focus:outline-none"
                  />
                </div>
                {searchResults.length > 0 && (
                  <div className="absolute z-20 mt-1 w-full rounded-xl border border-slate-200 bg-white shadow-lg divide-y divide-slate-100">
                    {searchResults.map((p) => (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => {
                          setSearchQuery("");
                          setSearchResults([]);
                          submitCount({ productId: p.id, mode: "add" });
                        }}
                        className="flex w-full items-center justify-between px-4 py-2.5 text-left text-sm hover:bg-orange-50"
                      >
                        <div>
                          <div className="font-bold text-slate-900">{p.name}</div>
                          <div className="text-xs text-slate-500">
                            {p.itemCode || p.barcode || "No code"} • {p.unit}
                          </div>
                        </div>
                        <span className="text-xs font-bold text-orange-600">+ Add</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Last scanned highlight */}
          {lastScannedLine && (
            <div className="rounded-2xl border-2 border-emerald-300 bg-emerald-50/70 p-4 flex flex-wrap items-center justify-between gap-4">
              <div>
                <span className="text-2xs font-extrabold uppercase tracking-wider text-emerald-700">
                  Last Scanned Item
                </span>
                <h3 className="text-lg font-extrabold text-slate-900">
                  {lastScannedLine.product.name}
                </h3>
                <p className="text-xs text-slate-600">
                  System at count:{" "}
                  <span className="font-mono font-bold">
                    {formatQty(
                      lastScannedLine.systemQtyMilliAtCount,
                      lastScannedLine.product.uom,
                      lastScannedLine.product.isLoose
                    )}
                  </span>{" "}
                  • Variance:{" "}
                  <span
                    className={`font-mono font-bold ${
                      lastScannedLine.deltaMilli === 0
                        ? "text-slate-600"
                        : lastScannedLine.deltaMilli > 0
                        ? "text-emerald-700"
                        : "text-red-700"
                    }`}
                  >
                    {lastScannedLine.deltaMilli > 0 ? "+" : ""}
                    {formatQty(
                      lastScannedLine.deltaMilli,
                      lastScannedLine.product.uom,
                      lastScannedLine.product.isLoose
                    )}
                  </span>
                </p>
              </div>
              {isEditable && (
                <div className="flex items-center gap-2">
                  <button
                    onClick={() =>
                      submitCount({
                        productId: lastScannedLine.productId,
                        countedQtyMilli: Math.max(
                          0,
                          lastScannedLine.countedQtyMilli -
                            lastScannedLine.product.qtyStepMilli
                        ),
                        mode: "set",
                      })
                    }
                    className="h-11 w-11 rounded-xl border border-slate-300 bg-white text-lg font-bold hover:bg-slate-100"
                  >
                    −
                  </button>
                  <button
                    onClick={() => openKeypad(lastScannedLine)}
                    className="min-w-[110px] rounded-xl border-2 border-emerald-500 bg-white px-4 py-2 text-center font-mono text-xl font-extrabold text-slate-900"
                  >
                    {formatQty(
                      lastScannedLine.countedQtyMilli,
                      lastScannedLine.product.uom,
                      lastScannedLine.product.isLoose
                    )}
                  </button>
                  <button
                    onClick={() =>
                      submitCount({
                        productId: lastScannedLine.productId,
                        incrementQtyMilli: lastScannedLine.product.qtyStepMilli,
                        mode: "add",
                      })
                    }
                    className="h-11 w-11 rounded-xl border border-slate-300 bg-white text-lg font-bold hover:bg-slate-100"
                  >
                    +
                  </button>
                  <button
                    onClick={() => openKeypad(lastScannedLine)}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-slate-900 px-3.5 py-2.5 text-xs font-bold text-white"
                  >
                    <Calculator size={15} /> Keypad
                  </button>
                </div>
              )}
            </div>
          )}

          {/* Counted lines list */}
          <div className="rounded-2xl border border-slate-200 bg-white overflow-hidden shadow-xs">
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-50 text-xs font-bold uppercase text-slate-500 border-b border-slate-200">
                <tr>
                  <th className="px-4 py-3">Product</th>
                  <th className="px-4 py-3 text-right">System (at count)</th>
                  <th className="px-4 py-3 text-right">Counted</th>
                  <th className="px-4 py-3 text-right">Diff</th>
                  <th className="px-4 py-3 text-right">Edit</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {audit.lines.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="px-4 py-8 text-center text-slate-400">
                      Scan a barcode above to start counting.
                    </td>
                  </tr>
                ) : (
                  audit.lines.map((line) => (
                    <tr
                      key={line.id}
                      className={
                        line.id === lastScannedLine?.id ? "bg-emerald-50/40" : ""
                      }
                    >
                      <td className="px-4 py-3">
                        <div className="font-bold text-slate-900">{line.product.name}</div>
                        <div className="text-xs text-slate-500">
                          {line.product.itemCode || line.product.barcode || line.product.unit}
                        </div>
                      </td>
                      <td className="px-4 py-3 text-right font-mono text-slate-600">
                        {formatQty(
                          line.systemQtyMilliAtCount,
                          line.product.uom,
                          line.product.isLoose
                        )}
                      </td>
                      <td className="px-4 py-3 text-right font-mono font-bold text-slate-900">
                        {formatQty(
                          line.countedQtyMilli,
                          line.product.uom,
                          line.product.isLoose
                        )}
                      </td>
                      <td
                        className={`px-4 py-3 text-right font-mono font-bold ${
                          line.deltaMilli === 0
                            ? "text-slate-400"
                            : line.deltaMilli > 0
                            ? "text-emerald-600"
                            : "text-red-600"
                        }`}
                      >
                        {line.deltaMilli > 0 ? "+" : ""}
                        {formatQty(
                          line.deltaMilli,
                          line.product.uom,
                          line.product.isLoose
                        )}
                      </td>
                      <td className="px-4 py-3 text-right">
                        {isEditable && (
                          <button
                            onClick={() => openKeypad(line)}
                            className="rounded-lg border border-slate-200 px-2.5 py-1 text-xs font-bold text-slate-700 hover:bg-slate-100"
                          >
                            Set Qty
                          </button>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        /* Review Tab */
        <div className="space-y-4">
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            <div className="rounded-xl border border-slate-200 bg-white p-4">
              <div className="text-xs font-bold text-slate-500">Items Counted</div>
              <div className="text-2xl font-extrabold text-slate-900 mt-1">
                {audit.summary.totalLines}
              </div>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-4">
              <div className="text-xs font-bold text-slate-500">Discrepancies</div>
              <div className="text-2xl font-extrabold text-amber-600 mt-1">
                {audit.summary.discrepancyCount}
              </div>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-4">
              <div className="text-xs font-bold text-slate-500">Surplus / Loss</div>
              <div className="text-sm font-bold mt-1">
                <span className="text-emerald-600">
                  +{formatRupees(audit.summary.gainPaise)}
                </span>{" "}
                /{" "}
                <span className="text-red-600">
                  -{formatRupees(audit.summary.lossPaise)}
                </span>
              </div>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-4">
              <div className="text-xs font-bold text-slate-500">Net Variance (at Avg Cost)</div>
              <div
                className={`text-2xl font-extrabold mt-1 ${
                  audit.summary.netVariancePaise >= 0
                    ? "text-emerald-600"
                    : "text-red-600"
                }`}
              >
                {formatRupees(audit.summary.netVariancePaise)}
              </div>
            </div>
          </div>

          <div className="rounded-2xl border border-slate-200 bg-white overflow-hidden shadow-xs">
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-50 text-xs font-bold uppercase text-slate-500 border-b border-slate-200">
                <tr>
                  <th className="px-4 py-3">Product</th>
                  <th className="px-4 py-3 text-right">System</th>
                  <th className="px-4 py-3 text-right">Counted</th>
                  <th className="px-4 py-3 text-right">Variance Qty</th>
                  <th className="px-4 py-3 text-right">Avg Cost</th>
                  <th className="px-4 py-3 text-right">₹ Variance</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {audit.reviewLines.map((line) => (
                  <tr key={line.id}>
                    <td className="px-4 py-3 font-bold text-slate-900">
                      {line.product.name}
                    </td>
                    <td className="px-4 py-3 text-right font-mono text-slate-600">
                      {formatQty(
                        line.systemQtyMilliAtCount,
                        line.product.uom,
                        line.product.isLoose
                      )}
                    </td>
                    <td className="px-4 py-3 text-right font-mono font-bold">
                      {formatQty(
                        line.countedQtyMilli,
                        line.product.uom,
                        line.product.isLoose
                      )}
                    </td>
                    <td
                      className={`px-4 py-3 text-right font-mono font-bold ${
                        line.deltaMilli === 0
                          ? "text-slate-400"
                          : line.deltaMilli > 0
                          ? "text-emerald-600"
                          : "text-red-600"
                      }`}
                    >
                      {line.deltaMilli > 0 ? "+" : ""}
                      {formatQty(
                        line.deltaMilli,
                        line.product.uom,
                        line.product.isLoose
                      )}
                    </td>
                    <td className="px-4 py-3 text-right font-mono text-slate-500">
                      {formatRupees(line.unitCostPaise)}
                    </td>
                    <td
                      className={`px-4 py-3 text-right font-mono font-extrabold ${
                        line.variancePaise === 0
                          ? "text-slate-400"
                          : line.variancePaise > 0
                          ? "text-emerald-600"
                          : "text-red-600"
                      }`}
                    >
                      {line.variancePaise > 0 ? "+" : ""}
                      {formatRupees(line.variancePaise)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Loose-item / Quantity Keypad Modal */}
      {keypadLine && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-sm rounded-2xl bg-white p-5 shadow-xl space-y-4">
            <div>
              <div className="text-xs font-bold uppercase text-slate-400">
                Set Counted Quantity ({keypadLine.product.uom})
              </div>
              <h3 className="text-lg font-extrabold text-slate-900">
                {keypadLine.product.name}
              </h3>
            </div>
            <input
              type="text"
              readOnly
              value={keypadValue}
              className="w-full rounded-xl border-2 border-slate-200 bg-slate-50 px-4 py-3 text-right font-mono text-2xl font-extrabold text-slate-900"
            />
            {keypadLine.product.isLoose && (
              <div className="grid grid-cols-3 gap-2">
                {["0.25", "0.5", "1"].map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => setKeypadValue(preset)}
                    className="rounded-lg bg-orange-50 py-2 text-xs font-bold text-orange-700 hover:bg-orange-100"
                  >
                    {preset} {keypadLine.product.uom}
                  </button>
                ))}
              </div>
            )}
            <div className="grid grid-cols-3 gap-2">
              {["1", "2", "3", "4", "5", "6", "7", "8", "9", ".", "0", "⌫"].map(
                (key) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => {
                      if (key === "⌫") {
                        setKeypadValue((v) => v.slice(0, -1));
                      } else if (key === ".") {
                        setKeypadValue((v) => (v.includes(".") ? v : v ? `${v}.` : "0."));
                      } else {
                        setKeypadValue((v) => (v === "0" ? key : `${v}${key}`));
                      }
                    }}
                    className="rounded-xl border border-slate-200 bg-slate-50 py-3 text-lg font-bold text-slate-900 hover:bg-slate-100"
                  >
                    {key}
                  </button>
                )
              )}
            </div>
            <div className="flex gap-2 pt-2">
              <button
                type="button"
                onClick={() => setKeypadLine(null)}
                className="flex-1 rounded-xl border border-slate-300 py-2.5 text-sm font-bold text-slate-600"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleKeypadSubmit}
                className="flex-1 rounded-xl bg-orange-600 py-2.5 text-sm font-bold text-white hover:bg-orange-700"
              >
                Save Qty
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Apply Confirmation Modal */}
      {confirmApplyOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-xl space-y-4">
            <h3 className="text-lg font-extrabold text-slate-900">
              Apply Stock Audit Adjustments?
            </h3>
            <p className="text-sm text-slate-600">
              This will post <strong>{audit.summary.discrepancyCount}</strong>{" "}
              <code className="rounded bg-slate-100 px-1 py-0.5 text-xs">
                MANUAL_ADJUSTMENT
              </code>{" "}
              ledger movements. Net variance:{" "}
              <strong
                className={
                  audit.summary.netVariancePaise >= 0
                    ? "text-emerald-600"
                    : "text-red-600"
                }
              >
                {formatRupees(audit.summary.netVariancePaise)}
              </strong>
              . Sales made after each item was counted are automatically preserved.
            </p>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setConfirmApplyOpen(false)}
                className="rounded-xl border border-slate-300 px-4 py-2 text-sm font-bold text-slate-700"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={applying}
                onClick={handleApplyAudit}
                className="rounded-xl bg-emerald-600 px-4 py-2 text-sm font-bold text-white hover:bg-emerald-700 disabled:opacity-50"
              >
                {applying ? "Applying..." : "Confirm & Apply"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
