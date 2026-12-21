"use client";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";
import { ArrowLeft, Download, MessageCircle, Pencil, HandCoins } from "lucide-react";
import clsx from "clsx";
import { formatMoney } from "@/lib/format";
import { useToast } from "@/components/toast";
import BalanceChip from "@/components/admin/parties/BalanceChip";
import PartyForm, { Field, Modal, inputCls } from "@/components/admin/parties/PartyForm";

interface Party {
  id: string; name: string; phone: string | null; address: string | null; type: "CUSTOMER" | "SUPPLIER" | "BOTH";
  balance: number; creditLimit: number | null; openingBalance: number; user?: { name: string | null; email: string | null } | null;
}
interface Row { id: string; at: string; type: string; debit: number; credit: number; balance: number; note: string | null }
interface Statement { opening: number; closing: number; rows: Row[]; totals: { debit: number; credit: number } }

const fmtDate = (iso: string) =>
  new Intl.DateTimeFormat("en-IN", { day: "2-digit", month: "short", year: "2-digit", timeZone: "Asia/Kolkata" }).format(new Date(iso));
const today = () => new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);

function PaymentModal({ party, direction, onClose, onSaved }: {
  party: Party; direction: "in" | "out"; onClose: () => void; onSaved: () => void;
}) {
  const toast = useToast((s) => s.show);
  const clientRef = useMemo(() => crypto.randomUUID(), []);
  const [amount, setAmount] = useState(party.balance !== 0 ? String(Math.abs(party.balance) / 100) : "");
  const [method, setMethod] = useState("CASH");
  const [reference, setReference] = useState("");
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);

  async function save() {
    const paise = Math.round(Number(amount) * 100);
    if (!paise || paise <= 0) return toast("Enter a valid amount");
    setSaving(true);
    try {
      const res = await fetch(`/api/admin/parties/${party.id}/payment-${direction}`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ amount: paise, method, reference: reference || null, note: note || null, clientRef }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed");
      toast("Payment recorded");
      onSaved();
    } catch (e: any) {
      toast(e.message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal title={direction === "in" ? "Payment received" : "Payment to supplier"} onClose={onClose}>
      <div className="space-y-3">
        <Field label="Amount (₹)">
          <input className={`${inputCls} text-lg font-extrabold tabular-nums`} inputMode="decimal" autoFocus value={amount} onChange={(e) => setAmount(e.target.value)} />
        </Field>
        <div className="flex gap-1 rounded-lg bg-slate-100 p-1">
          {["CASH", "UPI", "CHEQUE", "BANK"].map((m) => (
            <button key={m} onClick={() => setMethod(m)}
              className={clsx("flex-1 rounded-md py-1.5 text-xs font-bold", method === m ? "bg-white text-slate-900 shadow-sm" : "text-slate-500")}>{m}</button>
          ))}
        </div>
        {method !== "CASH" && (
          <Field label={method === "CHEQUE" ? "Cheque no." : "Reference / UTR"}>
            <input className={inputCls} value={reference} onChange={(e) => setReference(e.target.value)} />
          </Field>
        )}
        <Field label="Note"><input className={inputCls} value={note} onChange={(e) => setNote(e.target.value)} /></Field>
        <button onClick={save} disabled={saving}
          className="w-full rounded-lg bg-gradient-to-r from-orange-500 to-amber-600 py-2.5 text-sm font-bold text-white shadow-md disabled:opacity-60">
          {saving ? "Saving…" : "Record payment"}
        </button>
      </div>
    </Modal>
  );
}

export default function PartyDetailPage() {
  const { id } = useParams<{ id: string }>();
  const toast = useToast((s) => s.show);
  const [party, setParty] = useState<Party | null>(null);
  const [extra, setExtra] = useState<{ bills: any[]; purchases: any[]; payments: any[] }>({ bills: [], purchases: [], payments: [] });
  const [stmt, setStmt] = useState<Statement | null>(null);
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [tab, setTab] = useState<"ledger" | "bills" | "purchases" | "payments">("ledger");
  const [modal, setModal] = useState<null | "edit" | "in" | "out">(null);
  const [notFound, setNotFound] = useState(false);

  const range = useMemo(() => {
    const sp = new URLSearchParams();
    if (from) sp.set("from", from);
    if (to) sp.set("to", to);
    return sp;
  }, [from, to]);

  const load = useCallback(async () => {
    const [d, s] = await Promise.all([
      fetch(`/api/admin/parties/${id}`), fetch(`/api/admin/parties/${id}/statement?${range}`),
    ]);
    if (d.status === 404) return setNotFound(true);
    if (d.ok) {
      const data = await d.json();
      setParty(data.party);
      setExtra({ bills: data.bills, purchases: data.purchases, payments: data.payments });
    }
    if (s.ok) setStmt(await s.json());
  }, [id, range]);

  useEffect(() => { load(); }, [load]);

  async function remind() {
    const res = await fetch(`/api/admin/parties/${id}/reminder`);
    const data = await res.json();
    if (!res.ok) return toast(data.error || "Cannot create reminder");
    window.open(data.url, "_blank", "noopener");
  }

  if (notFound) return <div className="p-10 text-center font-semibold text-slate-500">Party not found</div>;
  if (!party) return <div className="p-10 text-center text-sm font-semibold text-slate-400">Loading…</div>;

  const isSupplier = party.type !== "CUSTOMER";
  const canPayIn = party.type !== "SUPPLIER";
  const tabs = [["ledger", "Ledger"], ["bills", "Bills"], ...(isSupplier ? [["purchases", "Purchases"]] : []), ["payments", "Payments"]] as const;

  return (
    <div className="space-y-5">
      <Link href="/admin/parties" className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-500 hover:text-slate-800">
        <ArrowLeft size={14} /> All parties
      </Link>

      <div className="flex flex-wrap items-start justify-between gap-4 rounded-2xl border border-slate-200 bg-white p-5">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-2xl font-extrabold tracking-tight text-slate-900">{party.name}</h1>
            <button onClick={() => setModal("edit")} aria-label="Edit" className="text-slate-400 hover:text-slate-700"><Pencil size={16} /></button>
          </div>
          <div className="mt-1 text-sm font-medium tabular-nums text-slate-500">
            {party.phone ?? "No phone"} · {party.type.toLowerCase()}{party.address ? ` · ${party.address}` : ""}
          </div>
          {party.user && <div className="mt-1 text-xs font-semibold text-sky-600">Linked app user: {party.user.name || party.user.email}</div>}
          {party.creditLimit != null && <div className="mt-1 text-xs font-semibold text-slate-400">Credit limit {formatMoney(party.creditLimit)}</div>}
        </div>
        <div className="text-right">
          <BalanceChip balance={party.balance} />
          <div className="mt-3 flex flex-wrap justify-end gap-2">
            {canPayIn && (
              <button onClick={() => setModal("in")} className="flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-2 text-xs font-bold text-white">
                <HandCoins size={14} /> Payment in
              </button>
            )}
            {isSupplier && (
              <button onClick={() => setModal("out")} className="flex items-center gap-1.5 rounded-lg bg-red-600 px-3.5 py-2 text-xs font-bold text-white">
                <HandCoins size={14} /> Payment out
              </button>
            )}
            {party.balance > 0 && (
              <button onClick={remind} className="flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-3.5 py-2 text-xs font-bold text-emerald-700">
                <MessageCircle size={14} /> WhatsApp remind
              </button>
            )}
            <a href={`/api/admin/parties/${id}/statement?${new URLSearchParams([...range, ["format", "pdf"]])}`}
              className="flex items-center gap-1.5 rounded-lg border border-slate-200 px-3.5 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50">
              <Download size={14} /> Statement PDF
            </a>
          </div>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex gap-1 rounded-lg bg-slate-100 p-1">
          {tabs.map(([v, l]) => (
            <button key={v} onClick={() => setTab(v as typeof tab)}
              className={clsx("rounded-md px-3.5 py-1.5 text-xs font-bold", tab === v ? "bg-white text-slate-900 shadow-sm" : "text-slate-500")}>{l}</button>
          ))}
        </div>
        {tab === "ledger" && (
          <div className="flex items-center gap-2 text-xs font-semibold text-slate-500">
            <input type="date" value={from} max={today()} onChange={(e) => setFrom(e.target.value)} className={`${inputCls} !w-auto`} />
            to
            <input type="date" value={to} max={today()} onChange={(e) => setTo(e.target.value)} className={`${inputCls} !w-auto`} />
          </div>
        )}
      </div>

      <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white">
        {tab === "ledger" && stmt && (
          <table className="w-full text-sm tabular-nums">
            <thead className="bg-slate-50 text-2xs font-extrabold uppercase tracking-wider text-slate-500">
              <tr>
                <th className="px-4 py-2.5 text-left">Date</th><th className="px-4 py-2.5 text-left">Details</th>
                <th className="px-4 py-2.5 text-right">Debit</th><th className="px-4 py-2.5 text-right">Credit</th>
                <th className="px-4 py-2.5 text-right">Balance</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              <tr className="bg-slate-50/60 font-semibold text-slate-500">
                <td className="px-4 py-2" colSpan={4}>Opening balance</td>
                <td className="px-4 py-2 text-right"><Bal v={stmt.opening} /></td>
              </tr>
              {stmt.rows.map((r) => (
                <tr key={r.id}>
                  <td className="whitespace-nowrap px-4 py-2 font-medium text-slate-600">{fmtDate(r.at)}</td>
                  <td className="px-4 py-2 text-slate-800"><span className="font-bold">{r.type.replace(/_/g, " ")}</span>{r.note && <span className="text-slate-500"> · {r.note}</span>}</td>
                  <td className="px-4 py-2 text-right text-slate-700">{r.debit ? formatMoney(r.debit) : ""}</td>
                  <td className="px-4 py-2 text-right text-slate-700">{r.credit ? formatMoney(r.credit) : ""}</td>
                  <td className="px-4 py-2 text-right"><Bal v={r.balance} /></td>
                </tr>
              ))}
              <tr className="bg-slate-50 font-extrabold">
                <td className="px-4 py-2.5" colSpan={2}>Total / closing</td>
                <td className="px-4 py-2.5 text-right">{formatMoney(stmt.totals.debit)}</td>
                <td className="px-4 py-2.5 text-right">{formatMoney(stmt.totals.credit)}</td>
                <td className="px-4 py-2.5 text-right"><Bal v={stmt.closing} /></td>
              </tr>
            </tbody>
          </table>
        )}

        {tab === "bills" && (
          <SimpleTable empty="No credit bills" head={["Bill", "Date", "Amount", "Paid", "Outstanding"]}
            rows={extra.bills.map((b) => [b.invoiceNumber || b.orderNumber, fmtDate(b.createdAt), formatMoney(b.amount), formatMoney(b.paid),
              b.outstanding > 0 ? <span className="font-bold text-red-600">{formatMoney(b.outstanding)}</span> : <span className="font-bold text-emerald-600">Settled</span>])} />
        )}
        {tab === "purchases" && (
          <SimpleTable empty="No purchases" head={["Doc", "Supplier bill", "Date", "Total", "Paid"]}
            rows={extra.purchases.map((p) => [<Link key={p.id} href={`/admin/purchases/${p.id}`} className="font-bold text-orange-600">{p.docNumber}</Link>,
              p.billNo, fmtDate(p.billDate), formatMoney(p.total), formatMoney(p.paid)])} />
        )}
        {tab === "payments" && (
          <SimpleTable empty="No payments" head={["Date", "Direction", "Amount", "Note"]}
            rows={extra.payments.map((p) => [fmtDate(p.createdAt), p.type === "PAYMENT_IN" ? "Received" : "Paid",
              formatMoney(p.credit || p.debit), p.note ?? ""])} />
        )}
      </div>
      {tab === "bills" && <p className="text-xs font-medium text-slate-400">Payments received settle the oldest credit bills first (FIFO).</p>}

      {modal === "edit" && <PartyForm party={party} onClose={() => setModal(null)} onSaved={() => { setModal(null); load(); }} />}
      {(modal === "in" || modal === "out") && (
        <PaymentModal party={party} direction={modal} onClose={() => setModal(null)} onSaved={() => { setModal(null); load(); }} />
      )}
    </div>
  );
}

function Bal({ v }: { v: number }) {
  if (v === 0) return <span className="font-bold text-slate-400">0</span>;
  return <span className={clsx("font-bold", v > 0 ? "text-emerald-600" : "text-red-600")}>{formatMoney(Math.abs(v))} {v > 0 ? "Dr" : "Cr"}</span>;
}

function SimpleTable({ head, rows, empty }: { head: string[]; rows: React.ReactNode[][]; empty: string }) {
  if (!rows.length) return <div className="p-10 text-center text-sm font-medium text-slate-400">{empty}</div>;
  return (
    <table className="w-full text-sm tabular-nums">
      <thead className="bg-slate-50 text-2xs font-extrabold uppercase tracking-wider text-slate-500">
        <tr>{head.map((h, i) => <th key={h} className={clsx("px-4 py-2.5", i >= 2 && h !== "Note" ? "text-right" : "text-left")}>{h}</th>)}</tr>
      </thead>
      <tbody className="divide-y divide-slate-100">
        {rows.map((r, i) => (
          <tr key={i}>{r.map((c, j) => <td key={j} className={clsx("px-4 py-2 text-slate-700", j >= 2 && head[j] !== "Note" && "text-right")}>{c}</td>)}</tr>
        ))}
      </tbody>
    </table>
  );
}
