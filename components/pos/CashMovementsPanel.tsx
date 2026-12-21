"use client";

import { useEffect, useState } from "react";
import { Printer, Undo2 } from "lucide-react";
import type { PrintableReceipt } from "@/lib/pos/usePrinter";
import { PinFields, PosDialog, RegisterError, useSubmit } from "./PosDialog";
import { ApiError, money, parseAmount, posApi, type Approval, type Settings, type Shift, type Staff } from "./register";

type MovementType = "PETTY_PAYOUT" | "CASH_IN" | "BANK_DEPOSIT" | "OWNER_WITHDRAWAL" | "EXPENSE";
const labels: Record<MovementType, string> = { PETTY_PAYOUT: "Petty payout", CASH_IN: "Cash in", BANK_DEPOSIT: "Bank deposit", OWNER_WITHDRAWAL: "Owner withdrawal", EXPENSE: "Expense" };
type Movement = { id: string; amount: number; type: MovementType; category?: string; paidTo?: string; note?: string;
  actorId: string; createdAt: string; reversalOfId?: string; direction: "IN" | "OUT" };
type History = { entries: Movement[]; expectedCash: number };

export function CashMovementsPanel({ initial, shift, cashier, settings, staff, allowed, online = true, print, refreshShift, close }: {
  initial: MovementType; shift: Shift; cashier: Staff; settings: Settings; staff: Staff[];
  allowed: MovementType[]; online?: boolean | null;
  print: (receipt: PrintableReceipt) => Promise<void>; refreshShift: () => void; close: () => void;
}) {
  const [type, setType] = useState(allowed.includes(initial) ? initial : allowed[0]);
  const [history, setHistory] = useState<History>({ entries: [], expectedCash: shift.expectedCash });
  const [last, setLast] = useState<(Movement & { offlineSaved?: boolean }) | null>(null);
  const [amount, setAmount] = useState("");
  const [category, setCategory] = useState("");
  const [paidTo, setPaidTo] = useState("");
  const [note, setNote] = useState("");
  const [printSlip, setPrintSlip] = useState(false);
  const [approval, setApproval] = useState<Approval>({ approverId: "", pin: "" });
  const [names, setNames] = useState<string[]>(() => {
    try { return JSON.parse(localStorage.getItem("quickcart.pos.paidTo") || "[]"); } catch { return []; }
  });
  const submit = useSubmit();
  const identity = { terminalId: shift.terminalId, shiftId: shift.id };
  const endpoint = "cash-movements?terminalId=" + encodeURIComponent(shift.terminalId);
  const value = parseAmount(amount) ?? 0;
  const needsApproval = type === "PETTY_PAYOUT" && value > settings.pettyPayoutMaxWithoutApproval;
  const exceeds = type !== "CASH_IN" && value > history.expectedCash;

  useEffect(() => {
    const controller = new AbortController();
    posApi<History>(endpoint, undefined, controller.signal).then(setHistory).catch(() => {});
    return () => controller.abort();
  }, [endpoint]);

  const refresh = async () => { setHistory(await posApi<History>(endpoint)); refreshShift(); };
  const slip = (entry: Movement) => print({
    orderNumber: entry.id, storeName: "Semart", report: { title: labels[entry.type], rows: [
      ["Date", new Date(entry.createdAt).toLocaleString("en-IN")], ["Amount", money(entry.amount)],
      ["Category", entry.category || "—"], ["Paid to", entry.paidTo || "—"], ["Cashier", cashier.name], ["Note", entry.note || "—"],
    ] },
  });
  const columns = history.entries.filter(entry => !entry.reversalOfId);
  const undone = new Set(history.entries.map(entry => entry.reversalOfId));
  return <PosDialog title={initial === "PETTY_PAYOUT" ? "Petty payout" : "Cash movements"} close={() => { if (!submit.busy) close(); }}>
    <form className="register-stack" onSubmit={event => {
      event.preventDefault();
      void submit.run(async () => {
        const offline = typeof window !== "undefined" ? window.quickcartDesktop?.offline : undefined;
        const payload = {
          ...identity, type, amount: value, category: category || undefined, paidTo: paidTo.trim() || undefined,
          note: note.trim() || undefined, ...(needsApproval ? approval : {}),
        };
        let entry: Movement & { offlineSaved?: boolean };
        const queueOffline = async () => {
          const queued = await offline!.queueCashMovement(payload);
          const localEntry: Movement & { offlineSaved?: boolean } = {
            id: queued.localId,
            amount: value,
            type,
            category: category || undefined,
            paidTo: paidTo.trim() || undefined,
            note: note.trim() || undefined,
            actorId: cashier.id,
            createdAt: queued.createdAtClient,
            direction: type === "CASH_IN" ? "IN" : "OUT",
            offlineSaved: true,
          };
          setHistory(old => ({
            expectedCash: old.expectedCash + (type === "CASH_IN" ? value : -value),
            entries: [localEntry, ...old.entries],
          }));
          return localEntry;
        };
        if (offline && online === false) {
          entry = await queueOffline();
        } else {
          try {
            entry = await posApi<Movement>("cash-movements", payload);
          } catch (err) {
            if (offline && !(err instanceof ApiError)) {
              entry = await queueOffline();
            } else {
              throw err;
            }
          }
        }
        setLast(entry);
        if (paidTo.trim()) {
          const recent = [paidTo.trim(), ...names.filter(name => name !== paidTo.trim())].slice(0, 12);
          localStorage.setItem("quickcart.pos.paidTo", JSON.stringify(recent));
          setNames(recent);
        }
        setAmount(""); setPaidTo(""); setNote(""); setApproval({ approverId: "", pin: "" });
        if (!entry.offlineSaved) await refresh();
        if (printSlip) await slip(entry);
      });
    }}>
      <div className="register-choices">{allowed.map(kind =>
        <button key={kind} type="button" className={type === kind ? "chosen" : ""} onClick={() => { setType(kind); setCategory(""); }}>{labels[kind]}</button>)}</div>
      <div className="tender-total"><span>Expected drawer cash</span><strong>{money(history.expectedCash)}</strong></div>
      <label>Amount (₹)<input autoFocus data-pos-focus inputMode="decimal" value={amount} onChange={event => setAmount(event.target.value)}/></label>
      <div className="register-choices">{[5, 10, 20, 50, 100].map(quick =>
        <button key={quick} type="button" onClick={() => setAmount(String(quick))}>₹{quick}</button>)}</div>
      {(type === "PETTY_PAYOUT" || type === "EXPENSE") && <>
        <span>Category</span>
        <div className="register-choices">{settings.pettyCategories.map(label =>
          <button key={label} type="button" className={label === category ? "chosen" : ""} onClick={() => setCategory(label === category ? "" : label)}>{label}</button>)}</div>
      </>}
      <div className="form-columns">
        <label>Paid to<input list="pos-payees" value={paidTo} maxLength={100} onChange={event => setPaidTo(event.target.value)}/>
          <datalist id="pos-payees">{names.map(name => <option key={name} value={name}/>)}</datalist>
        </label>
        <label>Note<input value={note} maxLength={200} onChange={event => setNote(event.target.value)}/></label>
      </div>
      {needsApproval && <PinFields staff={staff} managers value={approval} onChange={setApproval}/>}
      <label className="check"><input type="checkbox" checked={printSlip} onChange={event => setPrintSlip(event.target.checked)}/>Print a slip</label>
      <RegisterError message={submit.error || (exceeds ? "Amount exceeds the drawer cash" : "")}/>
      <button type="submit" className="primary" disabled={!type || !value || exceeds || submit.busy}>{`Record ${type ? labels[type].toLowerCase() : "movement"}`}</button>
    </form>
    {last && <p className="positive" role="status">{labels[last.type]} {last.offlineSaved ? "saved offline · will sync" : "recorded"} · {money(last.amount)}</p>}
    {columns.length > 0 && <section className="register-stack recent-moves">
      <h3>Shift movements</h3>
      {columns.map(entry => {
        const reversed = undone.has(entry.id);
        const canUndo = !reversed && (cashier.role !== "CASHIER" || (entry.actorId === cashier.id && Date.now() - Date.parse(entry.createdAt) < 300_000));
        return <div key={entry.id} className="movement-row">
          <div><strong>{labels[entry.type]}</strong><small>{entry.paidTo || entry.category || new Date(entry.createdAt).toLocaleTimeString("en-IN")}</small></div>
          <span>{reversed ? "Reversed" : money(entry.amount)}</span>
          <button type="button" aria-label="Print movement slip" disabled={submit.busy} onClick={() => void submit.run(() => slip(entry))}><Printer size={17}/></button>
          {canUndo && <button type="button" disabled={submit.busy} onClick={() => void submit.run(async () => {
            await posApi(`cash-movements/${entry.id}/reverse`, { ...identity, reason: "Cash movement undone at the register" });
            await refresh();
          })}><Undo2 size={17}/>Undo</button>}
        </div>;
      })}
    </section>}
  </PosDialog>;
}
