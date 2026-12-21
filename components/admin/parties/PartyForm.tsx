"use client";
import { useState } from "react";
import { X } from "lucide-react";
import { useToast } from "@/components/toast";

export interface PartyLite {
  id?: string;
  type: "CUSTOMER" | "SUPPLIER" | "BOTH";
  name: string;
  phone: string | null;
  address: string | null;
  creditLimit: number | null;
  openingBalance: number;
}

export const inputCls =
  "w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-medium text-slate-800 outline-none focus:border-orange-400 focus:ring-2 focus:ring-orange-100";

export function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs">
      <div className="w-full max-w-md rounded-2xl bg-white p-5 shadow-xl">
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-base font-extrabold text-slate-900">{title}</h2>
          <button onClick={onClose} aria-label="Close" className="text-slate-400 hover:text-slate-700"><X size={18} /></button>
        </div>
        {children}
      </div>
    </div>
  );
}

export function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1 block text-2xs font-extrabold uppercase tracking-wider text-slate-500">{label}</span>
      {children}
    </label>
  );
}

/** Add / edit party. Opening balance is entered in rupees with a direction toggle. */
export default function PartyForm({
  party, onClose, onSaved,
}: { party?: PartyLite; onClose: () => void; onSaved: () => void }) {
  const toast = useToast((s) => s.show);
  const open = party?.openingBalance ?? 0;
  const [name, setName] = useState(party?.name ?? "");
  const [type, setType] = useState<PartyLite["type"]>(party?.type ?? "CUSTOMER");
  const [phone, setPhone] = useState(party?.phone ?? "");
  const [address, setAddress] = useState(party?.address ?? "");
  const [credit, setCredit] = useState(party?.creditLimit != null ? String(party.creditLimit / 100) : "");
  const [openAmt, setOpenAmt] = useState(open ? String(Math.abs(open) / 100) : "");
  const [dir, setDir] = useState<"owe_me" | "i_owe">(open < 0 ? "i_owe" : "owe_me");
  const [saving, setSaving] = useState(false);

  async function save() {
    if (!name.trim()) return toast("Name is required");
    setSaving(true);
    const amt = Math.round(Number(openAmt || 0) * 100);
    const body = {
      type, name, phone: phone || null, address: address || null,
      creditLimit: credit ? Math.round(Number(credit) * 100) : null,
      openingBalance: dir === "owe_me" ? amt : -amt,
    };
    try {
      const res = await fetch(party?.id ? `/api/admin/parties/${party.id}` : "/api/admin/parties", {
        method: party?.id ? "PUT" : "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed");
      toast(party?.id ? "Party updated" : "Party added");
      onSaved();
    } catch (e: any) {
      toast(e.message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal title={party?.id ? "Edit party" : "Add party"} onClose={onClose}>
      <div className="space-y-3">
        <Field label="Name"><input className={inputCls} value={name} onChange={(e) => setName(e.target.value)} autoFocus /></Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Type">
            <select className={inputCls} value={type} onChange={(e) => setType(e.target.value as PartyLite["type"])}>
              <option value="CUSTOMER">Customer</option>
              <option value="SUPPLIER">Supplier</option>
              <option value="BOTH">Both</option>
            </select>
          </Field>
          <Field label="Phone"><input className={`${inputCls} tabular-nums`} inputMode="tel" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="10-digit" /></Field>
        </div>
        <Field label="Address"><input className={inputCls} value={address} onChange={(e) => setAddress(e.target.value)} /></Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Credit limit (₹)"><input className={`${inputCls} tabular-nums`} inputMode="decimal" value={credit} onChange={(e) => setCredit(e.target.value)} placeholder="No limit" /></Field>
          <Field label="Opening balance (₹)"><input className={`${inputCls} tabular-nums`} inputMode="decimal" value={openAmt} onChange={(e) => setOpenAmt(e.target.value)} placeholder="0" /></Field>
        </div>
        <div className="flex gap-2">
          {([["owe_me", "They owe me (to receive)"], ["i_owe", "I owe them (to pay)"]] as const).map(([v, l]) => (
            <button key={v} type="button" onClick={() => setDir(v)}
              className={`flex-1 rounded-lg border px-3 py-2 text-xs font-bold ${dir === v
                ? v === "owe_me" ? "border-emerald-500 bg-emerald-50 text-emerald-700" : "border-red-500 bg-red-50 text-red-700"
                : "border-slate-200 text-slate-500"}`}>{l}</button>
          ))}
        </div>
        <button onClick={save} disabled={saving}
          className="w-full rounded-lg bg-gradient-to-r from-orange-500 to-amber-600 py-2.5 text-sm font-bold text-white shadow-md disabled:opacity-60">
          {saving ? "Saving…" : "Save"}
        </button>
      </div>
    </Modal>
  );
}
