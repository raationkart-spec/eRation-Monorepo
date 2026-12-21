"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Loader2, Plus, Printer, Save, Search, Trash2, Upload, X } from "lucide-react";
import clsx from "clsx";
import { formatMoney } from "@/lib/format";
import { useToast } from "@/components/toast";
import { lineAmounts } from "@/lib/purchasing/cost";

type Account = "CASH_DRAWER" | "UPI" | "BANK";
interface CatalogProduct {
  id: string; name: string; itemCode: string | null; barcode: string | null; unit: string;
  mrp: number; costPrice: number | null; trackBatch?: boolean; barcodes?: { code: string }[];
}
const hasCode = (p: CatalogProduct, q: string) =>
  p.itemCode?.toLowerCase() === q || p.barcode?.toLowerCase() === q || !!p.barcodes?.some((b) => b.code.toLowerCase() === q);
interface Line {
  key: string; productId: string; name: string; unit: string; trackBatch: boolean; purchaseItemId?: string;
  qty: string; free: string; rate: string; disc: string; batch: string; expiry: string; mrp: string;
}
interface Supplier { id: string; name: string; phone?: string | null }
interface MrpChange { productId: string; name: string; oldMrp: number; newMrp: number; price: number }

const COLS = ["qty", "free", "rate", "disc", "batch", "expiry", "mrp"] as const;
const num = (s: string) => (s.trim() === "" || isNaN(Number(s)) ? 0 : Number(s));
const toPaise = (s: string) => Math.round(num(s) * 100);
const toMilli = (s: string) => Math.round(num(s) * 1000);
const rupees = (p: number | null | undefined) => (p ? String(p / 100) : "");
const input = "w-full rounded-md border border-slate-200 bg-white px-2 py-1.5 text-sm tabular-nums outline-none focus:border-orange-400 focus:ring-1 focus:ring-orange-300 disabled:bg-slate-50 disabled:text-slate-600";

function lineTotal(l: Line) {
  try {
    return lineAmounts({ qtyMilli: Math.max(0, toMilli(l.qty)), rate: Math.max(0, toPaise(l.rate)), discountBp: Math.min(10000, Math.max(0, Math.round(num(l.disc) * 100))) }).lineTotal;
  } catch { return 0; }
}

export function PurchaseEditor({ purchaseId }: { purchaseId?: string }) {
  const router = useRouter();
  const toast = useToast((s) => s.show);
  const [loading, setLoading] = useState(!!purchaseId);
  const [status, setStatus] = useState<"DRAFT" | "POSTED" | "CANCELLED">("DRAFT");
  const [docNumber, setDocNumber] = useState<string | null>(null);
  const [id, setId] = useState<string | undefined>(purchaseId);
  const [supplier, setSupplier] = useState<Supplier | null>(null);
  const [billNo, setBillNo] = useState("");
  const [billDate, setBillDate] = useState(new Date().toISOString().slice(0, 10));
  const [photo, setPhoto] = useState<string | null>(null);
  const [lines, setLines] = useState<Line[]>([]);
  const [discount, setDiscount] = useState("");
  const [other, setOther] = useState("");
  const [roundOff, setRoundOff] = useState("");
  const [billTotal, setBillTotal] = useState("");
  const [payNow, setPayNow] = useState("");
  const [payAccount, setPayAccount] = useState<Account>("CASH_DRAWER");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [catalog, setCatalog] = useState<CatalogProduct[]>([]);
  const [scan, setScan] = useState("");
  const [returns, setReturns] = useState<any[]>([]);
  const [purchaseItems, setPurchaseItems] = useState<any[]>([]);
  const [postResult, setPostResult] = useState<{ mrpChanges: MrpChange[] } | null>(null);
  const [showReturn, setShowReturn] = useState(false);
  const scanRef = useRef<HTMLInputElement>(null);
  const readOnly = status !== "DRAFT";

  useEffect(() => {
    fetch("/api/admin/products").then((r) => (r.ok ? r.json() : { products: [] })).then((d) => setCatalog(d.products ?? []));
  }, []);

  const applyPurchase = useCallback((p: any) => {
    setStatus(p.status); setDocNumber(p.docNumber); setId(p.id);
    setSupplier(p.supplier ?? null); setBillNo(p.billNo); setBillDate(String(p.billDate).slice(0, 10));
    setPhoto(p.billPhotoUrl); setDiscount(rupees(p.discount)); setOther(rupees(p.otherCharges));
    setRoundOff(p.roundOff ? String(p.roundOff / 100) : ""); setPayNow(rupees(p.payNow)); setPayAccount(p.payAccount ?? "CASH_DRAWER");
    setNote(p.note ?? ""); setReturns(p.returns ?? []); setPurchaseItems(p.items ?? []);
    setLines((p.items ?? []).map((i: any) => ({
      key: i.id, purchaseItemId: i.id, productId: i.productId, name: i.product?.name ?? i.productId, unit: i.product?.unit ?? "",
      trackBatch: !!i.product?.trackBatch, qty: String(i.qtyMilli / 1000), free: i.freeQtyMilli ? String(i.freeQtyMilli / 1000) : "",
      rate: String(i.rate / 100), disc: i.discountBp ? String(i.discountBp / 100) : "", batch: i.batchNo ?? "",
      expiry: i.expiryDate ? String(i.expiryDate).slice(0, 10) : "", mrp: rupees(i.mrp),
    })));
  }, []);

  useEffect(() => {
    if (!purchaseId) return;
    fetch(`/api/admin/purchases/${purchaseId}`).then((r) => r.json()).then((d) => {
      if (d.purchase) applyPurchase(d.purchase); else toast(d.error ?? "Purchase not found");
      setLoading(false);
    });
  }, [purchaseId, applyPurchase, toast]);

  const subtotal = useMemo(() => lines.reduce((s, l) => s + lineTotal(l), 0), [lines]);
  const total = subtotal - toPaise(discount) + toPaise(other) + toPaise(roundOff);
  const expected = billTotal.trim() === "" ? null : toPaise(billTotal);
  const diff = expected === null ? null : total - expected;

  const matches = useMemo(() => {
    const q = scan.trim().toLowerCase();
    if (!q) return [];
    return catalog.filter((p) => p.name.toLowerCase().includes(q) || hasCode(p, q)).slice(0, 8);
  }, [scan, catalog]);

  const focusCell = (row: number, col: number) =>
    document.querySelector<HTMLInputElement>(`[data-cell="${row}-${col}"]`)?.focus();

  function addProduct(p: CatalogProduct) {
    const existing = lines.findIndex((l) => l.productId === p.id);
    if (existing >= 0) { setScan(""); setTimeout(() => focusCell(existing, 0), 0); return; }
    const row = lines.length;
    setLines((ls) => [...ls, {
      key: crypto.randomUUID(), productId: p.id, name: p.name, unit: p.unit, trackBatch: !!p.trackBatch,
      qty: "", free: "", rate: rupees(p.costPrice), disc: "", batch: "", expiry: "", mrp: rupees(p.mrp),
    }]);
    setScan("");
    setTimeout(() => focusCell(row, 0), 0);
  }

  function onScanKey(e: React.KeyboardEvent) {
    if (e.key !== "Enter") return;
    e.preventDefault();
    const q = scan.trim().toLowerCase();
    const exact = catalog.find((p) => hasCode(p, q));
    const pick = exact ?? matches[0];
    if (pick) addProduct(pick);
  }

  function onCellKey(e: React.KeyboardEvent, row: number, col: number) {
    if (e.key !== "Enter") return;
    e.preventDefault();
    if (col < COLS.length - 1) focusCell(row, col + 1);
    else if (row < lines.length - 1) focusCell(row + 1, 0);
    else scanRef.current?.focus();
  }

  const setLine = (key: string, patch: Partial<Line>) => setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...patch } : l)));

  function payload() {
    return {
      supplierId: supplier!.id, billNo: billNo.trim(), billDate,
      items: lines.map((l) => ({
        productId: l.productId, qtyMilli: toMilli(l.qty), freeQtyMilli: toMilli(l.free), rate: toPaise(l.rate),
        discountBp: Math.round(num(l.disc) * 100), mrp: l.mrp.trim() ? toPaise(l.mrp) : null,
        batchNo: l.batch.trim() || null, expiryDate: l.expiry || null,
      })),
      discount: toPaise(discount), otherCharges: toPaise(other), roundOff: toPaise(roundOff),
      payNow: toPaise(payNow), payAccount: toPaise(payNow) > 0 ? payAccount : null, billPhotoUrl: photo, note: note.trim() || null,
    };
  }

  function validate() {
    if (!supplier) return "Choose a supplier";
    if (!billNo.trim()) return "Enter the supplier bill number";
    if (!lines.length) return "Add at least one item";
    if (lines.some((l) => toMilli(l.qty) <= 0)) return "Every row needs a quantity";
    if (toPaise(payNow) > total) return "Payment cannot exceed the bill total";
    return null;
  }

  async function save(): Promise<string | null> {
    const err = validate();
    if (err) { toast(err); return null; }
    setBusy(true);
    const res = await fetch(id ? `/api/admin/purchases/${id}` : "/api/admin/purchases", {
      method: id ? "PUT" : "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload()),
    });
    const data = await res.json();
    setBusy(false);
    if (!res.ok) { toast(data.error ?? "Save failed"); return null; }
    setId(data.purchase.id);
    if (!id) router.replace(`/admin/purchases/${data.purchase.id}`);
    toast("Draft saved");
    return data.purchase.id;
  }

  async function post() {
    if (diff !== null && diff !== 0) { toast(`Total differs from the supplier bill by ${formatMoney(Math.abs(diff))}`); return; }
    const pid = await save();
    if (!pid) return;
    setBusy(true);
    const res = await fetch(`/api/admin/purchases/${pid}/post`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...(expected !== null && { expectedTotal: expected }), payNow: toPaise(payNow), payAccount }),
    });
    const data = await res.json();
    setBusy(false);
    if (!res.ok) { toast(data.error ?? "Posting failed"); return; }
    applyPurchase({ ...data.purchase, supplier, items: data.purchase.items.map((i: any) => ({ ...i, product: { name: lines.find((l) => l.productId === i.productId)?.name, unit: lines.find((l) => l.productId === i.productId)?.unit } })) });
    toast(`Posted ${data.purchase.docNumber}`);
    setPostResult({ mrpChanges: data.mrpChanges ?? [] });
  }

  async function cancel() {
    if (!id || !confirm("Cancel this purchase? Stock, supplier balance and payment will be reversed.")) return;
    setBusy(true);
    const res = await fetch(`/api/admin/purchases/${id}/cancel`, { method: "POST" });
    const data = await res.json();
    setBusy(false);
    if (!res.ok) { toast(data.error ?? "Cancel failed"); return; }
    setStatus("CANCELLED");
    toast("Purchase cancelled");
  }

  if (loading) return <div className="p-10 text-center text-slate-400"><Loader2 className="mx-auto animate-spin" /></div>;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <Link href="/admin/purchases" className="text-xs font-bold text-slate-500 hover:text-slate-800">← Purchases</Link>
          <h1 className="text-2xl font-extrabold tracking-tight text-slate-900">
            {docNumber ?? "New purchase"}{" "}
            <span className={clsx("ml-2 rounded-full px-2 py-0.5 align-middle text-2xs font-bold",
              status === "POSTED" ? "bg-emerald-100 text-emerald-800" : status === "CANCELLED" ? "bg-slate-200 text-slate-600" : "bg-amber-100 text-amber-800")}>{status}</span>
          </h1>
        </div>
        <div className="flex gap-2">
          {status === "DRAFT" && (
            <>
              <button disabled={busy} onClick={save} className="flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-4 py-2.5 text-sm font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-50"><Save size={15} /> Save draft</button>
              <button disabled={busy || (diff !== null && diff !== 0)} onClick={post}
                title={diff !== null && diff !== 0 ? "Total must match the supplier bill" : undefined}
                className="rounded-lg bg-gradient-to-r from-orange-500 to-amber-600 px-5 py-2.5 text-sm font-bold text-white shadow-md disabled:opacity-50">Post purchase</button>
            </>
          )}
          {status === "POSTED" && (
            <>
              <button onClick={() => setShowReturn(true)} className="rounded-lg border border-slate-200 bg-white px-4 py-2.5 text-sm font-bold text-slate-700 hover:bg-slate-50">Purchase return</button>
              <button disabled={busy} onClick={cancel} className="rounded-lg border border-red-200 bg-red-50 px-4 py-2.5 text-sm font-bold text-red-700 hover:bg-red-100 disabled:opacity-50">Cancel purchase</button>
            </>
          )}
        </div>
      </div>

      <div className="grid gap-4 rounded-xl border border-slate-200 bg-white p-4 shadow-2xs md:grid-cols-4">
        <SupplierPicker supplier={supplier} onChange={setSupplier} disabled={readOnly} />
        <label className="text-xs font-bold text-slate-500">Supplier bill no
          <input disabled={readOnly} value={billNo} onChange={(e) => setBillNo(e.target.value)} className={clsx(input, "mt-1")} />
        </label>
        <label className="text-xs font-bold text-slate-500">Bill date
          <input type="date" disabled={readOnly} value={billDate} onChange={(e) => setBillDate(e.target.value)} className={clsx(input, "mt-1")} />
        </label>
        <div className="text-xs font-bold text-slate-500">Bill photo
          <div className="mt-1 flex items-center gap-2">
            {photo && <a href={photo} target="_blank" rel="noreferrer" className="text-orange-600 underline">View</a>}
            {!readOnly && (
              <label className="flex cursor-pointer items-center gap-1.5 rounded-md border border-dashed border-slate-300 px-2.5 py-1.5 text-slate-600 hover:bg-slate-50">
                <Upload size={14} /> {photo ? "Replace" : "Upload"}
                <input type="file" accept="image/*" hidden onChange={async (e) => {
                  const f = e.target.files?.[0]; if (!f) return;
                  const fd = new FormData(); fd.append("file", f); fd.append("folder", "purchases");
                  const res = await fetch("/api/admin/upload", { method: "POST", body: fd });
                  const d = await res.json();
                  if (res.ok && d.url) setPhoto(d.url); else toast(d.error ?? "Upload failed");
                }} />
              </label>
            )}
          </div>
        </div>
      </div>

      {!readOnly && (
        <div className="relative">
          <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
          <input ref={scanRef} value={scan} onChange={(e) => setScan(e.target.value)} onKeyDown={onScanKey} autoFocus
            placeholder="Scan barcode or search item, press Enter to add"
            className="w-full rounded-xl border-2 border-slate-200 bg-white py-3 pl-10 pr-3 text-sm font-semibold outline-none focus:border-orange-400" />
          {matches.length > 0 && (
            <div className="absolute z-20 mt-1 w-full overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xl">
              {matches.map((p) => (
                <button key={p.id} onClick={() => addProduct(p)} className="flex w-full items-center justify-between px-4 py-2 text-left text-sm hover:bg-orange-50">
                  <span className="font-semibold">{p.name} <span className="font-normal text-slate-400">{p.unit}</span></span>
                  <span className="text-xs text-slate-400 tabular-nums">{p.itemCode ?? ""}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-2xs">
        <table className="w-full min-w-[980px] text-sm">
          <thead className="bg-slate-50 text-left text-2xs font-extrabold uppercase tracking-wider text-slate-500">
            <tr>
              <th className="px-3 py-2.5">#</th><th className="px-3 py-2.5">Item</th>
              {["Qty", "Free", "Rate ₹", "Disc %", "Batch", "Expiry", "MRP ₹"].map((h) => <th key={h} className="px-2 py-2.5">{h}</th>)}
              <th className="px-3 py-2.5 text-right">Total</th><th />
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {lines.map((l, row) => (
              <tr key={l.key}>
                <td className="px-3 py-1.5 text-slate-400 tabular-nums">{row + 1}</td>
                <td className="max-w-[240px] px-3 py-1.5 font-semibold">{l.name}<span className="ml-1 text-xs font-normal text-slate-400">{l.unit}</span></td>
                {COLS.map((c, ci) => (
                  <td key={c} className={clsx("px-1 py-1", c === "batch" || c === "expiry" ? "w-32" : "w-24")}>
                    <input data-cell={`${row}-${ci}`} disabled={readOnly} value={l[c]}
                      type={c === "expiry" ? "date" : "text"} inputMode={c === "batch" || c === "expiry" ? undefined : "decimal"}
                      placeholder={c === "batch" && l.trackBatch ? "batch" : ""}
                      onChange={(e) => setLine(l.key, { [c]: e.target.value } as Partial<Line>)}
                      onFocus={(e) => e.target.select?.()} onKeyDown={(e) => onCellKey(e, row, ci)} className={input} />
                  </td>
                ))}
                <td className="px-3 py-1.5 text-right font-bold tabular-nums">{formatMoney(lineTotal(l))}</td>
                <td className="px-2">
                  {!readOnly && <button onClick={() => setLines((ls) => ls.filter((x) => x.key !== l.key))} className="text-slate-300 hover:text-red-500"><Trash2 size={15} /></button>}
                </td>
              </tr>
            ))}
            {!lines.length && <tr><td colSpan={11} className="px-4 py-10 text-center text-slate-400">Scan or search an item to add the first row</td></tr>}
          </tbody>
        </table>
      </div>

      <div className="grid gap-4 md:grid-cols-2">
        <div className="space-y-3 rounded-xl border border-slate-200 bg-white p-4 shadow-2xs">
          <div className="grid grid-cols-2 gap-3">
            <label className="text-xs font-bold text-slate-500">Pay now ₹
              <input disabled={readOnly} inputMode="decimal" value={payNow} onChange={(e) => setPayNow(e.target.value)} className={clsx(input, "mt-1")} />
            </label>
            <label className="text-xs font-bold text-slate-500">Paid from
              <select disabled={readOnly} value={payAccount} onChange={(e) => setPayAccount(e.target.value as Account)} className={clsx(input, "mt-1")}>
                <option value="CASH_DRAWER">Cash drawer</option><option value="UPI">UPI</option><option value="BANK">Bank</option>
              </select>
            </label>
          </div>
          <label className="block text-xs font-bold text-slate-500">Note
            <input disabled={readOnly} value={note} onChange={(e) => setNote(e.target.value)} className={clsx(input, "mt-1")} />
          </label>
          {returns.length > 0 && (
            <div className="rounded-lg bg-slate-50 p-3 text-xs text-slate-600">
              <div className="mb-1 font-bold">Returns</div>
              {returns.map((r) => <div key={r.id} className="flex justify-between tabular-nums"><span>{r.docNumber}</span><span>{formatMoney(r.total)}</span></div>)}
            </div>
          )}
        </div>

        <div className="space-y-2 rounded-xl border border-slate-200 bg-white p-4 shadow-2xs">
          <Row label="Subtotal" value={formatMoney(subtotal)} />
          <MoneyRow label="Bill discount ₹" v={discount} set={setDiscount} disabled={readOnly} />
          <MoneyRow label="Other charges ₹ (freight)" v={other} set={setOther} disabled={readOnly} />
          <MoneyRow label="Round-off ₹" v={roundOff} set={setRoundOff} disabled={readOnly} />
          <div className="flex items-center justify-between border-t border-slate-200 pt-2 text-lg font-extrabold tabular-nums"><span>Grand total</span><span>{formatMoney(total)}</span></div>
          {!readOnly && (
            <>
              <MoneyRow label="Supplier bill total ₹" v={billTotal} set={setBillTotal} />
              {diff !== null && (
                <div className={clsx("rounded-lg px-3 py-2 text-sm font-bold tabular-nums", diff === 0 ? "bg-emerald-50 text-emerald-700" : "bg-red-50 text-red-700")}>
                  {diff === 0 ? "✓ Matches the supplier bill" : `Difference ${diff > 0 ? "+" : "−"}${formatMoney(Math.abs(diff))}`}
                </div>
              )}
            </>
          )}
        </div>
      </div>

      {postResult && <PostModal changes={postResult.mrpChanges} purchaseId={id} onClose={() => setPostResult(null)} />}
      {showReturn && id && (
        <ReturnModal purchaseId={id} items={purchaseItems} names={Object.fromEntries(lines.map((l) => [l.purchaseItemId, l.name]))}
          onClose={() => setShowReturn(false)}
          onDone={() => { setShowReturn(false); fetch(`/api/admin/purchases/${id}`).then((r) => r.json()).then((d) => d.purchase && applyPurchase(d.purchase)); }} />
      )}
    </div>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return <div className="flex items-center justify-between text-sm tabular-nums"><span className="text-slate-500">{label}</span><span className="font-semibold">{value}</span></div>;
}
function MoneyRow({ label, v, set, disabled }: { label: string; v: string; set: (s: string) => void; disabled?: boolean }) {
  return (
    <label className="flex items-center justify-between gap-3 text-sm text-slate-500">{label}
      <input disabled={disabled} inputMode="decimal" value={v} onChange={(e) => set(e.target.value)} className={clsx(input, "w-32 text-right")} />
    </label>
  );
}

function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
      <div className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-2xl bg-white p-5 shadow-2xl">
        <div className="mb-3 flex items-center justify-between"><h2 className="text-lg font-extrabold">{title}</h2>
          <button onClick={onClose} className="text-slate-400 hover:text-slate-700"><X size={18} /></button></div>
        {children}
      </div>
    </div>
  );
}

function PostModal({ changes, purchaseId, onClose }: { changes: MrpChange[]; purchaseId?: string; onClose: () => void }) {
  const toast = useToast((s) => s.show);
  const [busy, setBusy] = useState(false);
  const [alsoPrice, setAlsoPrice] = useState(false);
  const router = useRouter();
  async function update() {
    setBusy(true);
    let failed = 0;
    for (const c of changes) {
      const body: Record<string, unknown> = { id: c.productId, mrp: c.newMrp };
      if (alsoPrice && c.price >= c.oldMrp) body.price = c.newMrp; // only if it was selling at full MRP
      const res = await fetch("/api/admin/products", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      if (!res.ok) failed++;
    }
    setBusy(false);
    toast(failed ? `${failed} item(s) failed to update` : "MRP updated");
    if (!failed) onClose();
  }
  return (
    <Modal title="Purchase posted" onClose={onClose}>
      {changes.length > 0 && (
        <div className="mb-4">
          <p className="mb-2 text-sm font-semibold">MRP changed for {changes.length} items: update selling price?</p>
          <ul className="mb-3 divide-y divide-slate-100 rounded-lg border border-slate-200 text-sm tabular-nums">
            {changes.map((c) => <li key={c.productId} className="flex justify-between px-3 py-2"><span>{c.name}</span><span>{formatMoney(c.oldMrp)} → <b>{formatMoney(c.newMrp)}</b></span></li>)}
          </ul>
          <label className="mb-3 flex items-center gap-2 text-xs text-slate-600"><input type="checkbox" checked={alsoPrice} onChange={(e) => setAlsoPrice(e.target.checked)} /> Also move selling price to new MRP for items sold at full MRP</label>
          <button disabled={busy} onClick={update} className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-bold text-white disabled:opacity-50">Update MRP</button>
        </div>
      )}
      <div className="flex gap-2 border-t border-slate-100 pt-4">
        <button disabled title="Coming soon" className="flex cursor-not-allowed items-center gap-2 rounded-lg border border-slate-200 px-4 py-2 text-sm font-bold text-slate-400"><Printer size={15} /> Print labels</button>
        <button onClick={() => { onClose(); router.push("/admin/purchases"); }} className="rounded-lg bg-gradient-to-r from-orange-500 to-amber-600 px-4 py-2 text-sm font-bold text-white">Done</button>
        <button onClick={() => { onClose(); router.push("/admin/purchases/new"); }} className="rounded-lg border border-slate-200 px-4 py-2 text-sm font-bold text-slate-700"><Plus size={14} className="mr-1 inline" />New purchase</button>
      </div>
      <span hidden>{purchaseId}</span>
    </Modal>
  );
}

function ReturnModal({ purchaseId, items, names, onClose, onDone }: { purchaseId: string; items: any[]; names: Record<string, string>; onClose: () => void; onDone: () => void }) {
  const toast = useToast((s) => s.show);
  const [qty, setQty] = useState<Record<string, string>>({});
  const [refund, setRefund] = useState("");
  const [account, setAccount] = useState<Account>("CASH_DRAWER");
  const [busy, setBusy] = useState(false);
  async function submit() {
    const rows = items.filter((i) => num(qty[i.id] ?? "") > 0).map((i) => ({ purchaseItemId: i.id, qtyMilli: toMilli(qty[i.id]) }));
    if (!rows.length) { toast("Enter a return quantity"); return; }
    setBusy(true);
    const res = await fetch(`/api/admin/purchases/${purchaseId}/return`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ items: rows, refund: toPaise(refund), refundAccount: account }),
    });
    const d = await res.json();
    setBusy(false);
    if (!res.ok) { toast(d.error ?? "Return failed"); return; }
    toast(`Debit note ${d.purchaseReturn.docNumber} posted`);
    onDone();
  }
  return (
    <Modal title="Purchase return (debit note)" onClose={onClose}>
      <div className="space-y-2">
        {items.map((i) => (
          <div key={i.id} className="flex items-center justify-between gap-3 text-sm">
            <span className="font-semibold">{names[i.id] ?? i.product?.name} <span className="font-normal text-slate-400 tabular-nums">(bought {i.qtyMilli / 1000})</span></span>
            <input inputMode="decimal" placeholder="0" value={qty[i.id] ?? ""} onChange={(e) => setQty({ ...qty, [i.id]: e.target.value })} className={clsx(input, "w-24")} />
          </div>
        ))}
        <div className="grid grid-cols-2 gap-3 pt-2">
          <label className="text-xs font-bold text-slate-500">Refund received ₹<input inputMode="decimal" value={refund} onChange={(e) => setRefund(e.target.value)} className={clsx(input, "mt-1")} /></label>
          <label className="text-xs font-bold text-slate-500">Into
            <select value={account} onChange={(e) => setAccount(e.target.value as Account)} className={clsx(input, "mt-1")}>
              <option value="CASH_DRAWER">Cash drawer</option><option value="UPI">UPI</option><option value="BANK">Bank</option>
            </select></label>
        </div>
        <button disabled={busy} onClick={submit} className="mt-2 w-full rounded-lg bg-slate-900 py-2.5 text-sm font-bold text-white disabled:opacity-50">Post return</button>
      </div>
    </Modal>
  );
}

function SupplierPicker({ supplier, onChange, disabled }: { supplier: Supplier | null; onChange: (s: Supplier | null) => void; disabled?: boolean }) {
  const toast = useToast((s) => s.show);
  const [q, setQ] = useState("");
  const [results, setResults] = useState<Supplier[]>([]);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open) return;
    const t = setTimeout(async () => {
      const res = await fetch(`/api/admin/parties?type=SUPPLIER&limit=8&q=${encodeURIComponent(q)}`);
      if (res.ok) setResults((await res.json()).parties);
    }, 200);
    return () => clearTimeout(t);
  }, [q, open]);

  async function quickAdd() {
    const name = q.trim();
    if (!name) return;
    const res = await fetch("/api/admin/parties", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ type: "SUPPLIER", name }) });
    const d = await res.json();
    if (!res.ok) { toast(d.error ?? "Could not add supplier"); return; }
    onChange(d.party); setOpen(false); setQ("");
  }

  return (
    <div className="relative text-xs font-bold text-slate-500">Supplier
      <input disabled={disabled} value={open ? q : supplier?.name ?? ""} placeholder="Search supplier"
        onFocus={() => { setOpen(true); setQ(""); }} onBlur={() => setTimeout(() => setOpen(false), 150)}
        onChange={(e) => setQ(e.target.value)} className={clsx(input, "mt-1")} />
      {open && (
        <div className="absolute z-30 mt-1 w-full overflow-hidden rounded-lg border border-slate-200 bg-white text-sm font-normal text-slate-800 shadow-xl">
          {results.map((s) => <button key={s.id} onMouseDown={() => { onChange(s); setOpen(false); }} className="block w-full px-3 py-2 text-left hover:bg-orange-50">{s.name}</button>)}
          {q.trim() && <button onMouseDown={quickAdd} className="block w-full border-t border-slate-100 px-3 py-2 text-left font-bold text-orange-600 hover:bg-orange-50">+ Add “{q.trim()}” as supplier</button>}
        </div>
      )}
    </div>
  );
}
