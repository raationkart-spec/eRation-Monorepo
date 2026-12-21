"use client";
import { useEffect, useState } from "react";
import { Plus, Trash2, Wand2 } from "lucide-react";
import { useToast } from "@/components/toast";

export interface MasterState {
  costPrice: string;
  wholesalePrice: string;
  wholesaleMinQty: string;
  uom: string;
  isLoose: boolean;
  qtyStep: string;
  alternateUnits: { name: string; factor: string; barcode: string }[];
  rackLocation: string;
  preferredSupplierId: string;
  trackBatch: boolean;
  reorderLevel: string;
  reorderQty: string;
}

export const emptyMaster: MasterState = {
  costPrice: "", wholesalePrice: "", wholesaleMinQty: "", uom: "PCS", isLoose: false, qtyStep: "1",
  alternateUnits: [], rackLocation: "", preferredSupplierId: "", trackBatch: false, reorderLevel: "", reorderQty: "",
};

const UOMS = ["PCS", "KG", "G", "L", "ML", "PACK", "BOX", "DOZEN"];
const rupees = (p: unknown) => (p == null ? "" : String(Number(p) / 100));
const units = (m: unknown) => (m == null ? "" : String(Number(m) / 1000));

export function masterFromRecord(p: any): MasterState {
  const alt = Array.isArray(p.alternateUnits) ? p.alternateUnits : [];
  return {
    costPrice: rupees(p.costPrice), wholesalePrice: rupees(p.wholesalePrice), wholesaleMinQty: units(p.wholesaleMinQtyMilli),
    uom: p.uom ?? "PCS", isLoose: !!p.isLoose, qtyStep: units(p.qtyStepMilli ?? 1000) || "1",
    alternateUnits: alt.map((a: any) => ({ name: String(a.name ?? ""), factor: String(a.factor ?? ""), barcode: String(a.barcode ?? "") })),
    rackLocation: p.rackLocation ?? "", preferredSupplierId: p.preferredSupplierId ?? "", trackBatch: !!p.trackBatch,
    reorderLevel: units(p.reorderLevelMilli), reorderQty: units(p.reorderQtyMilli),
  };
}

const toPaise = (v: string) => (v.trim() === "" ? null : Math.round(parseFloat(v) * 100));
const toMilli = (v: string) => (v.trim() === "" ? null : Math.round(parseFloat(v) * 1000));

export function masterPayload(m: MasterState) {
  return {
    costPrice: toPaise(m.costPrice), wholesalePrice: toPaise(m.wholesalePrice),
    wholesaleMinQtyMilli: toMilli(m.wholesaleMinQty), uom: m.uom, isLoose: m.isLoose,
    qtyStepMilli: toMilli(m.qtyStep) ?? 1000,
    alternateUnits: m.alternateUnits.filter((a) => a.name.trim() && parseFloat(a.factor) > 0).map((a) => ({
      name: a.name.trim(), factor: parseFloat(a.factor), ...(a.barcode.trim() && { barcode: a.barcode.trim() }),
    })),
    rackLocation: m.rackLocation.trim() || null, preferredSupplierId: m.preferredSupplierId || null,
    trackBatch: m.trackBatch, reorderLevelMilli: toMilli(m.reorderLevel), reorderQtyMilli: toMilli(m.reorderQty),
  };
}

interface Barcode { code: string; unitMultiplierMilli: number; priceOverride: number | null }

export function ProductMasterSection({
  value, onChange, productId, price,
}: { value: MasterState; onChange: (m: MasterState) => void; productId?: string; price: number }) {
  const show = useToast((s) => s.show);
  const [suppliers, setSuppliers] = useState<{ id: string; name: string }[]>([]);
  const [barcodes, setBarcodes] = useState<Barcode[]>([]);
  const [newCode, setNewCode] = useState("");
  const [newMult, setNewMult] = useState("1");
  const [busy, setBusy] = useState(false);
  const set = <K extends keyof MasterState>(k: K, v: MasterState[K]) => onChange({ ...value, [k]: v });

  useEffect(() => {
    fetch("/api/admin/parties?type=SUPPLIER&limit=200").then((r) => r.json()).then((d) => setSuppliers(d.parties ?? [])).catch(() => {});
  }, []);
  useEffect(() => {
    if (!productId) return;
    fetch(`/api/admin/products/${productId}`).then((r) => r.json()).then((d) => setBarcodes(d.barcodes ?? [])).catch(() => {});
  }, [productId]);

  const cost = parseFloat(value.costPrice) || 0;
  const margin = price > 0 && cost > 0 ? ((price - cost) / price) * 100 : null;

  const api = async (url: string, init?: RequestInit) => {
    const res = await fetch(url, init);
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || "Request failed");
    return data;
  };
  const generate = async () => {
    try { setNewCode((await api("/api/admin/products/barcodes/generate", { method: "POST" })).code); }
    catch (e: any) { show(e.message); }
  };
  const addBarcode = async () => {
    if (!productId || !newCode.trim()) return;
    setBusy(true);
    try {
      const mult = Math.round((parseFloat(newMult) || 1) * 1000);
      const { barcode } = await api(`/api/admin/products/${productId}/barcodes`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code: newCode.trim(), unitMultiplierMilli: mult }),
      });
      setBarcodes((b) => [...b, barcode]);
      setNewCode(""); setNewMult("1");
    } catch (e: any) { show(e.message); } finally { setBusy(false); }
  };
  const removeBarcode = async (code: string) => {
    try {
      await api(`/api/admin/products/${productId}/barcodes?code=${encodeURIComponent(code)}`, { method: "DELETE" });
      setBarcodes((b) => b.filter((x) => x.code !== code));
    } catch (e: any) { show(e.message); }
  };

  return (
    <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm space-y-4">
      <h2 className="text-base font-bold text-slate-900 border-b border-slate-100 pb-2">
        5. Item master (cost, units, barcodes, location)
      </h2>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <L label="Cost price (₹)">
          <input inputMode="decimal" className="ainput tabular-nums" value={value.costPrice} onChange={(e) => set("costPrice", e.target.value)} />
          {margin !== null && (
            <p className={`mt-1 text-2xs font-bold tabular-nums ${margin < 0 ? "text-red-600" : "text-emerald-600"}`}>
              Margin {margin.toFixed(1)}%
            </p>
          )}
        </L>
        <L label="Wholesale price (₹)">
          <input inputMode="decimal" className="ainput tabular-nums" value={value.wholesalePrice} onChange={(e) => set("wholesalePrice", e.target.value)} />
        </L>
        <L label="Wholesale min qty">
          <input inputMode="decimal" className="ainput tabular-nums" value={value.wholesaleMinQty} onChange={(e) => set("wholesaleMinQty", e.target.value)} />
        </L>
        <L label="Unit of measure">
          <select className="ainput" value={value.uom} onChange={(e) => set("uom", e.target.value)}>
            {UOMS.map((u) => <option key={u}>{u}</option>)}
          </select>
        </L>
        <L label="Qty step (loose items)">
          <input inputMode="decimal" className="ainput tabular-nums" value={value.qtyStep} onChange={(e) => set("qtyStep", e.target.value)} />
        </L>
        <L label="Rack / location">
          <input className="ainput" value={value.rackLocation} onChange={(e) => set("rackLocation", e.target.value)} placeholder="e.g. A-3" />
        </L>
        <L label="Preferred supplier">
          <select className="ainput" value={value.preferredSupplierId} onChange={(e) => set("preferredSupplierId", e.target.value)}>
            <option value="">None</option>
            {suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
        </L>
        <L label="Reorder level">
          <input inputMode="decimal" className="ainput tabular-nums" value={value.reorderLevel} onChange={(e) => set("reorderLevel", e.target.value)} />
        </L>
        <L label="Reorder qty">
          <input inputMode="decimal" className="ainput tabular-nums" value={value.reorderQty} onChange={(e) => set("reorderQty", e.target.value)} />
        </L>
      </div>

      <div className="flex flex-wrap gap-6">
        <label className="flex items-center gap-2 text-sm font-semibold text-slate-800 cursor-pointer">
          <input type="checkbox" className="h-4 w-4 rounded accent-brand" checked={value.isLoose} onChange={(e) => set("isLoose", e.target.checked)} />
          Sold loose (weighed / fractional qty)
        </label>
        <label className="flex items-center gap-2 text-sm font-semibold text-slate-800 cursor-pointer">
          <input type="checkbox" className="h-4 w-4 rounded accent-brand" checked={value.trackBatch} onChange={(e) => set("trackBatch", e.target.checked)} />
          Track batch &amp; expiry
        </label>
      </div>

      <div className="border-t border-slate-100 pt-3">
        <div className="mb-2 flex items-center justify-between">
          <p className="text-sm font-bold text-slate-800">Alternate units</p>
          <button type="button" className="inline-flex items-center gap-1 text-xs font-bold text-brand-dark"
            onClick={() => set("alternateUnits", [...value.alternateUnits, { name: "", factor: "", barcode: "" }])}>
            <Plus size={14} /> Add unit
          </button>
        </div>
        {value.alternateUnits.map((a, i) => {
          const upd = (patch: Partial<typeof a>) =>
            set("alternateUnits", value.alternateUnits.map((x, j) => (j === i ? { ...x, ...patch } : x)));
          return (
            <div key={i} className="mb-2 grid grid-cols-[1fr_110px_1fr_36px] gap-2">
              <input className="ainput" placeholder="Name (e.g. Carton)" value={a.name} onChange={(e) => upd({ name: e.target.value })} />
              <input className="ainput tabular-nums" inputMode="decimal" placeholder="= base qty" value={a.factor} onChange={(e) => upd({ factor: e.target.value })} />
              <input className="ainput font-mono" placeholder="Barcode (optional)" value={a.barcode} onChange={(e) => upd({ barcode: e.target.value })} />
              <button type="button" aria-label="Remove unit" className="text-slate-400 hover:text-red-600"
                onClick={() => set("alternateUnits", value.alternateUnits.filter((_, j) => j !== i))}>
                <Trash2 size={16} />
              </button>
            </div>
          );
        })}
      </div>

      <div className="border-t border-slate-100 pt-3">
        <p className="mb-2 text-sm font-bold text-slate-800">Additional barcodes</p>
        {!productId ? (
          <p className="text-xs text-slate-500">Save the product first, then come back to add more barcodes.</p>
        ) : (
          <>
            <ul className="mb-3 space-y-1">
              {barcodes.length === 0 && <li className="text-xs text-slate-400">No additional barcodes.</li>}
              {barcodes.map((b) => (
                <li key={b.code} className="flex items-center justify-between rounded-lg bg-slate-50 px-3 py-1.5 text-sm">
                  <span className="font-mono">{b.code}
                    {b.unitMultiplierMilli !== 1000 && <span className="ml-2 text-2xs text-slate-500 tabular-nums">× {b.unitMultiplierMilli / 1000}</span>}
                  </span>
                  <button type="button" aria-label="Delete barcode" className="text-slate-400 hover:text-red-600" onClick={() => removeBarcode(b.code)}>
                    <Trash2 size={15} />
                  </button>
                </li>
              ))}
            </ul>
            <div className="grid grid-cols-[1fr_90px_auto_auto] gap-2">
              <input className="ainput font-mono" placeholder="Scan or type barcode" value={newCode} onChange={(e) => setNewCode(e.target.value)}
                onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); addBarcode(); } }} />
              <input className="ainput tabular-nums" inputMode="decimal" title="Pack multiplier" value={newMult} onChange={(e) => setNewMult(e.target.value)} />
              <button type="button" onClick={generate}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-3 text-xs font-bold text-slate-700 hover:bg-slate-50">
                <Wand2 size={14} /> Auto-generate internal EAN-13
              </button>
              <button type="button" disabled={busy || !newCode.trim()} onClick={addBarcode} className="btn-primary px-4 disabled:opacity-50">Add</button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

function L({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <label className="mb-1 block text-sm font-medium text-slate-700">{label}</label>
      {children}
    </div>
  );
}
