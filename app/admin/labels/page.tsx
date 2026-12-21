"use client";

import { useEffect, useState } from "react";
import {
  Barcode,
  FileDown,
  Printer,
  Search,
  Trash2,
  FileText,
  AlertTriangle,
  CheckCircle2,
} from "lucide-react";
import { usePrinter } from "@/lib/pos/usePrinter";

type LabelTemplate = "38x25" | "50x25" | "a4_65up";

interface LabelQueueItem {
  productId: string;
  name: string;
  mrpPaise: number;
  pricePaise: number;
  unit: string;
  barcode: string;
  qty: number;
}

interface ProductSearchResult {
  id: string;
  name: string;
  mrp: number;
  price: number;
  unit: string;
  barcode: string | null;
  itemCode: string | null;
}

function formatRs(paise: number): string {
  const r = paise / 100;
  return Number.isInteger(r) ? `₹${r}` : `₹${r.toFixed(2)}`;
}

export default function LabelsPage() {
  const {
    isElectron,
    printers,
    labelPrinterName,
    setLabelPrinterName,
    labelPrinterLang,
    setLabelPrinterLang,
  } = usePrinter();

  const [queue, setQueue] = useState<LabelQueueItem[]>([]);
  const [template, setTemplate] = useState<LabelTemplate>("38x25");
  const [packDate, setPackDate] = useState("");
  const [searchQuery, setSearchQuery] = useState("");
  const [searchResults, setSearchResults] = useState<ProductSearchResult[]>([]);
  const [purchaseIdInput, setPurchaseIdInput] = useState("");
  const [loadingPurchase, setLoadingPurchase] = useState(false);
  const [printingPdf, setPrintingPdf] = useState(false);
  const [printingRaw, setPrintingRaw] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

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

  const addProduct = (p: ProductSearchResult) => {
    setSearchQuery("");
    setSearchResults([]);
    setQueue((prev) => {
      const idx = prev.findIndex((i) => i.productId === p.id);
      if (idx >= 0) {
        const next = [...prev];
        next[idx] = { ...next[idx], qty: next[idx].qty + 1 };
        return next;
      }
      return [
        ...prev,
        {
          productId: p.id,
          name: p.name,
          mrpPaise: p.mrp,
          pricePaise: p.price,
          unit: p.unit,
          barcode: p.barcode || "",
          qty: 1,
        },
      ];
    });
  };

  const handleLoadPurchase = async (e: React.FormEvent) => {
    e.preventDefault();
    const id = purchaseIdInput.trim();
    if (!id) return;
    setLoadingPurchase(true);
    setError(null);
    setMessage(null);
    try {
      const res = await fetch(
        `/api/admin/labels/purchase/${encodeURIComponent(id)}`
      );
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Purchase bill not found");
        return;
      }
      setQueue(data.items || []);
      setMessage(
        `Loaded ${data.items?.length || 0} items from purchase ${
          data.purchase.docNumber || data.purchase.billNo
        } (${data.purchase.supplierName}).`
      );
    } finally {
      setLoadingPurchase(false);
    }
  };

  const handleGeneratePdf = async () => {
    if (queue.length === 0) return;
    setPrintingPdf(true);
    setError(null);
    setMessage(null);
    try {
      const res = await fetch("/api/admin/labels/pdf", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          template,
          packDate: packDate.trim() || undefined,
          items: queue.map((q) => ({ productId: q.productId, qty: q.qty })),
        }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        setError(data.error || "Failed to generate PDF");
        return;
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      window.open(url, "_blank", "noopener,noreferrer");
      setMessage("Label PDF generated.");
    } finally {
      setPrintingPdf(false);
    }
  };

  const handleRawDesktopPrint = async () => {
    if (queue.length === 0) return;
    if (template === "a4_65up") {
      setError("A4 65-up is for sheet printers — use Generate PDF.");
      return;
    }
    if (!window.quickcartDesktop?.printLabels) {
      setError("Desktop raw label printing requires the Electron desktop app.");
      return;
    }
    setPrintingRaw(true);
    setError(null);
    setMessage(null);
    try {
      const ensureRes = await fetch("/api/admin/labels/ensure-barcodes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          productIds: queue.map((q) => q.productId),
        }),
      });
      const ensureData = await ensureRes.json();
      if (!ensureRes.ok) {
        setError(ensureData.error || "Failed to resolve barcodes");
        return;
      }
      const map = new Map<string, any>(
        (ensureData.items || []).map((i: any) => [i.productId, i])
      );

      // Update local queue with any newly generated EAN-13 barcodes
      setQueue((prev) =>
        prev.map((q) => {
          const resolved = map.get(q.productId);
          return resolved ? { ...q, barcode: resolved.barcode } : q;
        })
      );

      const payloadItems = queue.map((q) => {
        const resolved = map.get(q.productId);
        return {
          name: resolved?.name || q.name,
          mrpPaise: resolved?.mrpPaise ?? q.mrpPaise,
          pricePaise: resolved?.pricePaise ?? q.pricePaise,
          barcode: resolved?.barcode || q.barcode,
          qty: q.qty,
          packDate: packDate.trim() || undefined,
        };
      });

      const printRes = await window.quickcartDesktop.printLabels(
        {
          items: payloadItems,
          template,
          lang: labelPrinterLang,
        },
        labelPrinterName || undefined
      );

      if (!printRes.success) {
        setError(printRes.error || "Raw label print failed");
        return;
      }
      setMessage(
        `Sent ${queue.reduce((s, i) => s + i.qty, 0)} labels to ${
          labelPrinterName || "default printer"
        } (${labelPrinterLang.toUpperCase()}).`
      );
    } finally {
      setPrintingRaw(false);
    }
  };

  const totalLabels = queue.reduce((s, i) => s + i.qty, 0);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-extrabold text-slate-900 flex items-center gap-2">
            <Barcode className="text-orange-500" /> Barcode Label Printing
          </h1>
          <p className="text-sm text-slate-500 mt-1">
            Print 38×25 mm, 50×25 mm, or A4 65-up barcode stickers. Items without barcodes automatically get an internal EAN-13.
          </p>
        </div>
      </div>

      {message && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-semibold text-emerald-800 flex items-center gap-2">
          <CheckCircle2 size={16} /> {message}
        </div>
      )}
      {error && (
        <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-semibold text-red-700 flex items-center gap-2">
          <AlertTriangle size={16} /> {error}
        </div>
      )}

      {/* Controls Row */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        {/* Product search */}
        <div className="lg:col-span-2 rounded-2xl border border-slate-200 bg-white p-4 space-y-3">
          <label className="block text-xs font-bold uppercase text-slate-500">
            Add Products
          </label>
          <div className="relative">
            <div className="flex items-center gap-2 rounded-xl border border-slate-300 px-3 py-2.5 bg-slate-50">
              <Search size={18} className="text-slate-400" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search by product name, barcode, or item code..."
                className="w-full bg-transparent text-sm focus:outline-none"
              />
            </div>
            {searchResults.length > 0 && (
              <div className="absolute z-20 mt-1 w-full rounded-xl border border-slate-200 bg-white shadow-lg divide-y divide-slate-100">
                {searchResults.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => addProduct(p)}
                    className="flex w-full items-center justify-between px-4 py-2.5 text-left text-sm hover:bg-orange-50"
                  >
                    <div>
                      <div className="font-bold text-slate-900">{p.name}</div>
                      <div className="text-xs text-slate-500">
                        {p.barcode || p.itemCode || "Auto EAN-13 on print"} • MRP{" "}
                        {formatRs(p.mrp)} • Our {formatRs(p.price)}
                      </div>
                    </div>
                    <span className="text-xs font-bold text-orange-600">+ Add</span>
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Load from purchase bill */}
          <form onSubmit={handleLoadPurchase} className="flex gap-2 pt-1">
            <div className="relative flex-1">
              <FileText
                size={16}
                className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400"
              />
              <input
                type="text"
                value={purchaseIdInput}
                onChange={(e) => setPurchaseIdInput(e.target.value)}
                placeholder="Or enter Purchase Bill ID / Doc #..."
                className="w-full rounded-xl border border-slate-200 pl-9 pr-3 py-2 text-xs"
              />
            </div>
            <button
              type="submit"
              disabled={loadingPurchase || !purchaseIdInput.trim()}
              className="rounded-xl bg-slate-900 px-3.5 py-2 text-xs font-bold text-white hover:bg-slate-800 disabled:opacity-50"
            >
              {loadingPurchase ? "Loading..." : "Load Purchase"}
            </button>
          </form>
        </div>

        {/* Template & Printer settings */}
        <div className="rounded-2xl border border-slate-200 bg-white p-4 space-y-3">
          <div>
            <label className="block text-xs font-bold uppercase text-slate-500 mb-1">
              Label Template
            </label>
            <select
              value={template}
              onChange={(e) => setTemplate(e.target.value as LabelTemplate)}
              className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm font-semibold bg-white"
            >
              <option value="38x25">38 × 25 mm (Single Thermal)</option>
              <option value="50x25">50 × 25 mm (Wide Thermal)</option>
              <option value="a4_65up">A4 65-up Sticker Sheet (PDF)</option>
            </select>
          </div>

          <div>
            <label className="block text-xs font-bold uppercase text-slate-500 mb-1">
              Pack Date (Optional)
            </label>
            <input
              type="text"
              value={packDate}
              onChange={(e) => setPackDate(e.target.value)}
              placeholder="e.g. 21/12/2026"
              className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
            />
          </div>

          {isElectron && (
            <div className="pt-1 border-t border-slate-100 space-y-2">
              <div className="grid grid-cols-3 gap-2">
                <div className="col-span-2">
                  <label className="block text-2xs font-bold uppercase text-slate-500 mb-1">
                    Label Printer
                  </label>
                  <select
                    value={labelPrinterName}
                    onChange={(e) => setLabelPrinterName(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-2 py-1.5 text-xs bg-white"
                  >
                    <option value="">Default / Receipt</option>
                    {printers.map((p) => (
                      <option key={p.name} value={p.name}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-2xs font-bold uppercase text-slate-500 mb-1">
                    Lang
                  </label>
                  <select
                    value={labelPrinterLang}
                    onChange={(e) =>
                      setLabelPrinterLang(e.target.value as "tspl" | "zpl")
                    }
                    className="w-full rounded-lg border border-slate-300 px-2 py-1.5 text-xs bg-white"
                  >
                    <option value="tspl">TSPL</option>
                    <option value="zpl">ZPL</option>
                  </select>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Queue Table */}
      <div className="rounded-2xl border border-slate-200 bg-white overflow-hidden shadow-xs">
        <div className="border-b border-slate-200 bg-slate-50 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="text-sm font-extrabold text-slate-800">
            Print Queue ({queue.length} items • {totalLabels} labels)
          </div>
          <div className="flex items-center gap-2">
            <button
              disabled={queue.length === 0 || printingPdf}
              onClick={handleGeneratePdf}
              className="inline-flex items-center gap-1.5 rounded-xl bg-slate-900 px-4 py-2 text-xs font-bold text-white hover:bg-slate-800 disabled:opacity-50"
            >
              <FileDown size={15} />
              {printingPdf ? "Generating PDF..." : "Download / Print PDF"}
            </button>
            {isElectron && template !== "a4_65up" && (
              <button
                disabled={queue.length === 0 || printingRaw}
                onClick={handleRawDesktopPrint}
                className="inline-flex items-center gap-1.5 rounded-xl bg-orange-600 px-4 py-2 text-xs font-bold text-white hover:bg-orange-700 disabled:opacity-50"
              >
                <Printer size={15} />
                {printingRaw
                  ? "Printing..."
                  : `Print Raw (${labelPrinterLang.toUpperCase()})`}
              </button>
            )}
          </div>
        </div>

        <table className="w-full text-left text-sm">
          <thead className="bg-slate-50 text-xs font-bold uppercase text-slate-500 border-b border-slate-200">
            <tr>
              <th className="px-4 py-3">Product</th>
              <th className="px-4 py-3">Barcode</th>
              <th className="px-4 py-3 text-right">MRP</th>
              <th className="px-4 py-3 text-right">Our Price</th>
              <th className="px-4 py-3 text-right">Labels Qty</th>
              <th className="px-4 py-3 text-right">Remove</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {queue.length === 0 ? (
              <tr>
                <td colSpan={6} className="px-4 py-8 text-center text-slate-400">
                  Search for products above or load a purchase bill to queue labels.
                </td>
              </tr>
            ) : (
              queue.map((item) => (
                <tr key={item.productId} className="hover:bg-slate-50">
                  <td className="px-4 py-3 font-bold text-slate-900">
                    {item.name}
                    <span className="ml-2 text-xs font-normal text-slate-500">
                      ({item.unit})
                    </span>
                  </td>
                  <td className="px-4 py-3 font-mono text-xs text-slate-600">
                    {item.barcode || (
                      <span className="rounded bg-amber-100 px-2 py-0.5 font-sans font-bold text-amber-800">
                        Auto EAN-13
                      </span>
                    )}
                  </td>
                  <td className="px-4 py-3 text-right font-mono">
                    {formatRs(item.mrpPaise)}
                  </td>
                  <td className="px-4 py-3 text-right font-mono font-bold text-emerald-700">
                    {formatRs(item.pricePaise)}
                  </td>
                  <td className="px-4 py-3 text-right">
                    <input
                      type="number"
                      min={1}
                      max={500}
                      value={item.qty}
                      onChange={(e) => {
                        const qty = Math.max(
                          1,
                          Math.min(500, Number(e.target.value) || 1)
                        );
                        setQueue((prev) =>
                          prev.map((q) =>
                            q.productId === item.productId ? { ...q, qty } : q
                          )
                        );
                      }}
                      className="w-20 rounded-lg border border-slate-300 px-2 py-1 text-right font-mono font-bold"
                    />
                  </td>
                  <td className="px-4 py-3 text-right">
                    <button
                      onClick={() =>
                        setQueue((prev) =>
                          prev.filter((q) => q.productId !== item.productId)
                        )
                      }
                      className="rounded-lg p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-600"
                    >
                      <Trash2 size={16} />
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
