"use client";

import { useEffect, useReducer, useState, type FormEvent } from "react";
import QRCode from "qrcode";
import Image from "next/image";
import { Banknote, CreditCard, Smartphone, UserRound, Split } from "lucide-react";
import { buildUpiPayload } from "@/lib/pos/customerDisplay";
import { suggestChangeNotes } from "@/lib/billing/cash";
import { PinFields, PosDialog, RegisterError, useSubmit } from "./PosDialog";
import { money, parseAmount, type Approval, type Settings, type Staff } from "./register";
import { initialTender, methods, tenderReducer, tenderTotals, type Method, type Tender } from "./tender";
import type { Customer } from "./usePosCart";

export type Payment = { method: Method; amount: number; tenderedAmount?: number; reference?: string };
export type Checkout = { payments: Payment[]; shortChangeWriteOff?: number };
const names = { CASH: "Cash", UPI: "UPI", CARD: "Card", CREDIT: "Credit / Khata" };
const icons = { CASH: Banknote, UPI: Smartphone, CARD: CreditCard, CREDIT: UserRound };
const notes = [2000, 500, 200, 100, 50, 20, 10, 5, 2, 1];

function storedTender(billId: string, total: number): Tender {
  try {
    const saved: { total: number; state: Tender } | null = JSON.parse(localStorage.getItem("quickcart.pos.tender." + billId) ?? "null");
    return saved?.total === total ? saved.state : initialTender(total);
  }
  catch { return initialTender(total); }
}

export function PaymentModal({ billId, total, settings, customer, canDiscount, canCredit, approvalNeeded, staff,
  locked, onUpi, close, confirm, hindi }: {
  billId: string; total: number; settings: Settings; customer?: Customer;
  canDiscount: boolean; canCredit: boolean; approvalNeeded: boolean; staff: Staff[]; locked: Checkout | null;
  onUpi: (amount: number) => void; close: () => void; confirm: (pay: Checkout, approval?: Approval) => Promise<void>; hindi: boolean;
}) {
  const [state, dispatch] = useReducer(tenderReducer, undefined, () => storedTender(billId, total));
  const [manual, setManual] = useState<string | null>(null);
  const [give, setGive] = useState<string | null>(null);
  const [reference, setReference] = useState("");
  const [qr, setQr] = useState("");
  const [approval, setApproval] = useState<Approval>({ approverId: "", pin: "" });
  const submit = useSubmit();
  const metrics = tenderTotals(state, total, settings.shortChangeMaxWriteOff);
  const cash = state.amounts.CASH;
  const upi = locked?.payments.find(payment => payment.method === "UPI")?.amount ?? state.amounts.UPI;
  const credit = state.amounts.CREDIT;
  const change = metrics.change;
  const suggested = change === null ? null : suggestChangeNotes(change - metrics.writeOff, settings.cashDenominations);
  const vpa = settings.upiVpa || process.env.NEXT_PUBLIC_UPI_VPA;
  const payload = upi && vpa ? buildUpiPayload({ vpa, amountPaise: upi, storeName: "Semart", billNo: billId.slice(0, 8) }) : "";

  useEffect(() => {
    try { localStorage.setItem("quickcart.pos.tender." + billId, JSON.stringify({ total, state })); } catch {}
  }, [billId, total, state]);
  useEffect(() => { onUpi(payload ? upi : 0); return () => onUpi(0); }, [upi, payload, onUpi]);
  useEffect(() => {
    let stale = false;
    if (payload) QRCode.toDataURL(payload, { width: 172, margin: 2 }).then(image => { if (!stale) setQr(image); }).catch(() => { if (!stale) setQr(""); });
    else setQr("");
    return () => { stale = true; };
  }, [payload]);

  const creditAllowed = !credit || (canCredit && customer);
  const ready = Boolean(locked || metrics.valid && creditAllowed && (give === null || parseAmount(give) !== null));
  const validApproval = !approvalNeeded || Boolean(approval.approverId && /^\d{4,6}$/.test(approval.pin));
  const save = (event: FormEvent) => {
    event.preventDefault();
    if (!ready || !validApproval || submit.busy) return;
    const payments: Payment[] = methods.filter(method => state.amounts[method] > 0).map(method => ({
      method, amount: state.amounts[method],
      ...(method === "CASH" ? { tenderedAmount: state.received! } :
        method === "UPI" && reference.trim() ? { reference: reference.trim() } : {}),
    }));
    void submit.run(() => confirm(locked ?? { payments, shortChangeWriteOff: metrics.writeOff || undefined }, approvalNeeded ? approval : undefined));
  };

  return <PosDialog title={hindi ? "भुगतान" : "Take payment"} close={() => { if (!submit.busy) close(); }}>
    <form className="register-stack" onSubmit={save}>
      <div className="tender-total"><span>{hindi ? "देय राशि" : "Amount due"}</span><strong>{money(total)}</strong></div>
      {locked ? <p role="status">Checkout confirmation was interrupted. Retry the saved payment to retrieve the same bill.</p> :
        <>
          <div className="register-choices">
            {methods.map(method => {
              const Icon = icons[method];
              return <button type="button" key={method} className={!state.split && state.amounts[method] > 0 ? "chosen" : ""}
                onClick={() => { dispatch({ type: "select", method, total }); setManual(null); setGive(null); }}
                disabled={method === "CREDIT" && (!customer || !canCredit)}><Icon size={20}/>{names[method]}</button>;
            })}
            <button type="button" className={state.split ? "chosen" : ""} onClick={() => dispatch({ type: "split" })}><Split size={20}/>Split</button>
          </div>
          {state.split && <div className="tender-split">
            {methods.map(method => <label key={method}>{names[method]} (₹)
              <input type="number" inputMode="decimal" min="0" step="0.01" placeholder="0.00"
                defaultValue={state.amounts[method] ? (state.amounts[method] / 100).toFixed(2) : ""}
                disabled={method === "CREDIT" && (!customer || !canCredit)}
                onChange={event => { setGive(null); dispatch({ type: "amount", method, amount: parseAmount(event.target.value) ?? 0 }); }}/>
            </label>)}
            <p className={metrics.remaining < 0 ? "negative" : ""}>Remaining <strong>{money(metrics.remaining)}</strong></p>
          </div>}
          {credit > 0 && customer && <p>{customer.name} · Credit limit {customer.creditLimit == null ? "unlimited" : money(customer.creditLimit)} · Outstanding {money(customer.balance)}</p>}
          {cash > 0 && <section className="register-stack">
            <div className="cash-entry">
              <label>{hindi ? "नकद मिला (₹)" : "Cash tendered (₹)"}
                <input autoFocus data-pos-focus aria-label="Cash tendered (₹)" inputMode="decimal" placeholder="0.00"
                  value={manual ?? (state.received === null ? "" : (state.received / 100).toFixed(2))}
                  onChange={event => { setManual(event.target.value); setGive(null); dispatch({ type: "received", amount: parseAmount(event.target.value) }); }}/>
              </label>
              <button type="button" onClick={() => { dispatch({ type: "received", amount: cash }); setManual(null); setGive(null); }}>Exact</button>
            </div>
            <div className="note-grid">
              {notes.map(note => <button type="button" key={note} onClick={() => {
                dispatch({ type: "note", amount: note * 100 }); setManual(null); setGive(null);
              }}>₹{note}</button>)}
            </div>
            <div className="change-panel">
              <span>{hindi ? "वापस दें" : "Return change"}</span>
              <strong data-testid="return-change">{change === null ? "—" : money(change - metrics.writeOff)}</strong>
              {suggested && <div>{suggested.notes.map(note => `₹${note.denom} × ${note.count}`).join(" · ")}
                {suggested.remainder > 0 && ` · ${money(suggested.remainder)} in small change`}</div>}
            </div>
            {change !== null && change > 0 && canDiscount && settings.shortChangeMaxWriteOff > 0 && <div className="cash-entry">
              <label>Short change · give (₹)
                <input inputMode="decimal" value={give ?? ""} placeholder={(change / 100).toFixed(2)}
                  onChange={event => { setGive(event.target.value || null); dispatch({ type: "give", amount: parseAmount(event.target.value) }); }}/>
              </label>
              {give !== null && <span>Write-off {money(metrics.writeOff)} · Max {money(settings.shortChangeMaxWriteOff)}</span>}
            </div>}
          </section>}
          {upi > 0 && <section className="upi-panel">
            {payload && qr ? <Image unoptimized alt="UPI payment QR" width={172} height={172} src={qr}/> : <p>Set the store UPI address to show a QR.</p>}
            <label>UPI reference<input value={reference} maxLength={80} onChange={event => setReference(event.target.value)} placeholder="Optional reference"/></label>
          </section>}
        </>}
      {approvalNeeded && <PinFields staff={staff} managers value={approval} onChange={setApproval}/>}
      <RegisterError message={submit.error}/>
      <button className="primary" type="submit" disabled={!ready || !validApproval || submit.busy}>
        {submit.busy ? "Saving bill…" : locked ? "Retry payment" : hindi ? "भुगतान पक्का करें" : "Confirm payment"}<kbd>↵</kbd>
      </button>
    </form>
  </PosDialog>;
}
