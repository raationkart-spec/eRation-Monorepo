"use client";

import { useEffect, useState } from "react";
import { Ban, Printer, Search } from "lucide-react";
import { renderBrowserReceipt } from "@/lib/pos/renderBrowserReceipt";
import type { PrintableReceipt } from "@/lib/pos/usePrinter";
import { PinFields, PosDialog, RegisterError, useSubmit } from "./PosDialog";
import { money, parseAmount, posApi, qty, type Approval, type RegisterReceipt, type Shift, type Staff } from "./register";

type InvoiceLine = {
  id: string; name: string; qtyMilli: number; returnedQtyMilli: number; qtyStepMilli: number;
  uom: string; unit: string;
};
type Invoice = {
  id: string; invoiceNumber: string | null; orderNumber: string; customerName: string;
  total: number; status: string; items: InvoiceLine[]; partyId: string | null;
};
type Entry = { selected: boolean; amount: string; damaged: boolean };
const emptyEntry: Entry = { selected: false, amount: "", damaged: false };

function invoiceQuery(raw: string) {
  const clean = raw.trim();
  try {
    const url = new URL(clean);
    if (url.protocol === "https:" || url.protocol === "http:") {
      return url.searchParams.get("invoice") ?? url.searchParams.get("bill") ?? decodeURIComponent(url.pathname.split("/").pop() || clean);
    }
  } catch {}
  return clean;
}

export function ReturnPanel({ shift, close, onReturn }: {
  shift: Shift; close: () => void; onReturn: (receipt: RegisterReceipt) => void;
}) {
  const [query, setQuery] = useState("");
  const [invoices, setInvoices] = useState<Invoice[]>([]);
  const [searched, setSearched] = useState(false);
  const [invoice, setInvoice] = useState<Invoice | null>(null);
  const [entries, setEntries] = useState<Record<string, Entry>>({});
  const [method, setMethod] = useState("CASH");
  const [reason, setReason] = useState("");
  const [savedId, setSavedId] = useState("");
  const submit = useSubmit();
  function select(item: Invoice) { setInvoice(item); setEntries({}); setMethod("CASH"); }
  const selected = invoice?.items.filter(line => entries[line.id]?.selected) ?? [];
  const lines = selected.map(line => ({
    orderItemId: line.id, qtyMilli: parseAmount(entries[line.id].amount, 3) ?? 0, damaged: entries[line.id].damaged,
  }));
  const valid = lines.length > 0 && lines.every((line, index) => {
    const item = selected[index];
    return line.qtyMilli > 0 && line.qtyMilli <= item.qtyMilli - item.returnedQtyMilli && line.qtyMilli % item.qtyStepMilli === 0;
  });
  const update = (id: string, patch: Partial<Entry>) => setEntries(old => ({ ...old, [id]: { ...(old[id] ?? emptyEntry), ...patch } }));
  const showReceipt = async (id: string) => {
    const result = await posApi<{ receipt: RegisterReceipt }>(`orders/${id}/receipt`);
    onReturn(result.receipt);
  };

  return <PosDialog title="Returns" close={() => { if (!submit.busy) close(); }}>
    <form className="register-stack" onSubmit={event => {
      event.preventDefault();
      void submit.run(async () => {
        const result = await posApi<{ invoices: Invoice[] }>("invoices/lookup?q=" + encodeURIComponent(invoiceQuery(query)));
        setInvoices(result.invoices);
        setSearched(true);
        if (result.invoices.length === 1) select(result.invoices[0]); else setInvoice(null);
      });
    }}>
      <label>Bill number, receipt code or customer
        <input autoFocus data-pos-focus value={query} maxLength={240} onChange={event => setQuery(event.target.value)} placeholder="Scan receipt or enter name / phone"/>
      </label>
      <button type="submit" disabled={!query.trim() || submit.busy || !!savedId}><Search size={18}/>Find bill</button>
    </form>
    {searched && !invoices.length && <p>No bills found.</p>}
    {invoices.length > 1 && <div className="register-stack invoice-results">{invoices.map(item =>
      <button key={item.id} type="button" className={invoice?.id === item.id ? "chosen" : ""} onClick={() => select(item)}>
        {item.invoiceNumber ?? item.orderNumber} · {item.customerName} · {money(item.total)}
      </button>)}</div>}
    {invoice && !savedId && <form className="register-stack invoice-results" onSubmit={event => {
      event.preventDefault();
      if (!valid) return;
      void submit.run(async () => {
        const result = await posApi<{ id: string }>("returns", {
          shiftId: shift.id, terminalId: shift.terminalId, orderId: invoice.id,
          lines, refundMethod: method, reason: reason || undefined,
        });
        setSavedId(result.id);
        await showReceipt(result.id);
      });
    }}>
      <h3>{invoice.invoiceNumber ?? invoice.orderNumber} · {invoice.customerName}</h3>
      {invoice.status === "CANCELLED" ? <p>This bill was voided.</p> : invoice.items.map(line => {
        const remaining = line.qtyMilli - line.returnedQtyMilli;
        const entry = entries[line.id] ?? emptyEntry;
        return <div className="return-line" key={line.id}>
          <label className="check"><input type="checkbox" checked={entry.selected} disabled={!remaining}
            onChange={event => update(line.id, { selected: event.target.checked, amount: entry.amount || String(remaining / 1000) })}/>
            {line.name} <small>{qty(remaining)} {line.uom?.toLowerCase()} available</small>
          </label>
          <label>Return quantity
            <input type="number" min={line.qtyStepMilli / 1000} max={remaining / 1000} step={line.qtyStepMilli / 1000}
              inputMode="decimal" aria-label={`Return quantity for ${line.name}`} disabled={!entry.selected} value={entry.amount}
              onChange={event => update(line.id, { amount: event.target.value })}/>
          </label>
          <label className="check"><input type="checkbox" disabled={!entry.selected} checked={entry.damaged}
            onChange={event => update(line.id, { damaged: event.target.checked })}/>Damaged</label>
        </div>;
      })}
      <div className="form-columns">
        <label>Refund method<select value={method} onChange={event => setMethod(event.target.value)}>
          <option value="CASH">Cash</option><option value="UPI">UPI</option><option value="CREDIT" disabled={!invoice.partyId}>Khata</option>
        </select></label>
        <label>Reason<input maxLength={200} value={reason} onChange={event => setReason(event.target.value)}/></label>
      </div>
      <button type="submit" className="primary" disabled={!valid || submit.busy || invoice.status === "CANCELLED"}>Record return</button>
    </form>}
    {savedId && <button type="button" onClick={() => void submit.run(() => showReceipt(savedId))}>View recorded return</button>}
    <RegisterError message={submit.error}/>
  </PosDialog>;
}

type Recent = Omit<Invoice, "items" | "partyId"> & { shiftId: string | null; createdAt: string };

export function RecentBills({ shift, allowVoid, staff, canApprove, close, show, refresh }: {
  shift: Shift; allowVoid: boolean; staff: Staff[]; canApprove: boolean; close: () => void;
  show: (receipt: RegisterReceipt) => void; refresh: () => void;
}) {
  const [bills, setBills] = useState<Recent[]>([]);
  const [error, setError] = useState("");
  const [target, setTarget] = useState<Recent | null>(null);
  const [reason, setReason] = useState("");
  const [approval, setApproval] = useState<Approval>({ approverId: "", pin: "" });
  const submit = useSubmit();
  useEffect(() => {
    const controller = new AbortController();
    posApi<{ orders: Recent[] }>("orders/recent", undefined, controller.signal)
      .then(result => setBills(result.orders)).catch(error => { if (!controller.signal.aborted) setError(error.message); });
    return () => controller.abort();
  }, []);

  return <PosDialog title={target ? "Void bill" : "Recent bills"} close={() => { if (!submit.busy) close(); }}>
    <div className="register-stack">
      {!target && bills.map(bill => <div className="movement-row" key={bill.id}>
        <span><strong>{bill.invoiceNumber ?? bill.orderNumber}</strong><small>{bill.customerName} · {new Date(bill.createdAt).toLocaleTimeString("en-IN")}</small></span>
        <b>{money(bill.total)}</b>
        <button type="button" disabled={submit.busy} onClick={() => void submit.run(async () => {
          show((await posApi<{ receipt: RegisterReceipt }>(`orders/${bill.id}/receipt`)).receipt);
        })}>Receipt</button>
        {bill.status === "CANCELLED" ? <small>Voided</small> : bill.shiftId === shift.id && (allowVoid || canApprove) &&
          <button type="button" onClick={() => setTarget(bill)}><Ban size={18}/>Void</button>}
      </div>)}
      {target && <form className="register-stack" onSubmit={event => {
        event.preventDefault();
        void submit.run(async () => {
          await posApi(`sales/${target.id}/void`, { reason, ...(!allowVoid ? { approval } : {}) });
          setBills(old => old.map(bill => bill.id === target.id ? { ...bill, status: "CANCELLED" } : bill));
          setTarget(null); setReason(""); setApproval({ approverId: "", pin: "" }); refresh();
        });
      }}>
        <p>{target.invoiceNumber ?? target.orderNumber} · {money(target.total)}</p>
        <label>Reason<input autoFocus data-pos-focus required maxLength={200} value={reason} onChange={event => setReason(event.target.value)}/></label>
        {!allowVoid && <PinFields value={approval} onChange={setApproval} staff={staff} managers/>}
        <div className="register-choices"><button type="button" onClick={() => setTarget(null)} disabled={submit.busy}>Back</button>
          <button type="submit" className="danger" disabled={!reason.trim() || submit.busy}>Void bill</button></div>
      </form>}
      <RegisterError message={error || submit.error}/>
    </div>
  </PosDialog>;
}

export function ReceiptPreview({ receipt, print, close, isReturn, paperWidth }: {
  receipt: PrintableReceipt; print: (receipt: PrintableReceipt) => Promise<void>; close: () => void; isReturn?: boolean; paperWidth: "58mm" | "80mm";
}) {
  const submit = useSubmit();
  const [html, setHtml] = useState("");
  const [previewError, setPreviewError] = useState("");
  useEffect(() => {
    let current = true;
    renderBrowserReceipt({ ...receipt, paperWidth }).then(document => { if (current) setHtml(document); })
      .catch(error => { if (current) setPreviewError(error.message); });
    return () => { current = false; };
  }, [receipt, paperWidth]);
  return <PosDialog title={isReturn ? "Return slip" : "Receipt preview"} close={close}>
    <div className="register-stack">
      <iframe className="receipt-paper" title={isReturn ? "Return slip document" : "Receipt document"} srcDoc={html}/>
      <RegisterError message={submit.error || previewError}/>
      <div className="register-choices">
        <button type="button" disabled={submit.busy} onClick={() => void submit.run(() => print(receipt))}><Printer size={18}/>Print {isReturn ? "return slip" : "receipt"}</button>
        <button autoFocus data-pos-focus type="button" className="primary" onClick={close}>Done <kbd>↵</kbd></button>
      </div>
    </div>
  </PosDialog>;
}
