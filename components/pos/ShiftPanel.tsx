"use client";

import { useEffect, useState } from "react";
import { ArrowUpRight, Clock3, Printer, Wallet } from "lucide-react";
import { buildShiftReportReceipt, type ShiftReport } from "@/lib/pos/shiftReportReceipt";
import type { PrintableReceipt } from "@/lib/pos/usePrinter";
import { PosDialog, RegisterError, useSubmit } from "./PosDialog";
import { money, parseAmount, posApi, type Settings, type Shift, type Terminal } from "./register";

type Notes = { denom: number; count: number }[];
function Denominations({ denominations, counts, setCounts }: {
  denominations: number[]; counts: Record<number, string>; setCounts: (counts: Record<number, string>) => void;
}) {
  return <div className="denominations">
    {denominations.map(denom => <label key={denom}>
      <span>₹{denom} ×</span><input aria-label={`Count ₹${denom}`} type="number" inputMode="numeric" min={0}
        max={Math.floor(2_147_483_647 / (denom * 100))} step={1} placeholder="0" value={counts[denom] ?? ""}
        onChange={event => setCounts({ ...counts, [denom]: event.target.value })}/>
    </label>)}
  </div>;
}

const countNotes = (counts: Record<number, string>): Notes => Object.entries(counts)
  .map(([denom, count]) => ({ denom: Number(denom), count: Number(count) })).filter(note => note.count > 0);
const totalNotes = (notes: Notes) => notes.reduce((sum, note) => sum + note.denom * 100 * note.count, 0);

export function ShiftGate({ terminals, terminal, setTerminal, settings, busy, online = true, onOpen, hindi }: {
  terminals: Terminal[]; terminal?: Terminal; setTerminal: (id: string) => void; settings: Settings;
  busy: boolean; online?: boolean | null; onOpen: (shift: Shift) => void; hindi: boolean;
}) {
  const [counts, setCounts] = useState<Record<number, string>>({});
  const [entered, setEntered] = useState("");
  const submit = useSubmit();
  const notes = countNotes(counts);
  const total = notes.length ? totalNotes(notes) : parseAmount(entered) ?? 0;
  return <div className="shift-gate">
    <section className="shift-card">
      <div className="gate-icon"><Wallet size={26}/></div>
      <h1>{hindi ? "पाली शुरू करें" : "Open shift"}</h1>
      <p>Count the drawer’s starting cash before taking the first payment.</p>
      <form className="register-stack" onSubmit={event => {
        event.preventDefault();
        if (!terminal || busy) return;
        void submit.run(async () => onOpen(await posApi("shifts/open", {
          terminalId: terminal.id, openingFloat: total, ...(notes.length ? { denominations: notes } : {}),
        })));
      }}>
        <label>Terminal<select value={terminal?.id ?? ""} onChange={event => { setCounts({}); setTerminal(event.target.value); }}>
          <option value="">Select terminal</option>
          {terminals.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
        </select></label>
        {!busy && !terminals.length && <p>Pair a terminal in administration to begin billing.</p>}
        <Denominations denominations={settings.cashDenominations} counts={counts} setCounts={setCounts}/>
        <label>Opening float (₹)
          <input inputMode="decimal" value={notes.length ? (total / 100).toFixed(2) : entered} placeholder="0.00" readOnly={!!notes.length}
            onChange={event => setEntered(event.target.value)}/>
        </label>
        <RegisterError message={submit.error || (online === false ? "Opening a shift requires an internet connection." : "")}/>
        <button className="primary" type="submit" disabled={busy || submit.busy || online === false || !terminal || Boolean(entered && !notes.length && parseAmount(entered) === null)}>
          {hindi ? "पाली शुरू करें" : "Open shift"} <ArrowUpRight size={18}/>
        </button>
      </form>
    </section>
  </div>;
}

export function ShiftPanel({ shift, terminal, cashier, settings, online = true, outboxCount = 0, print, onClosed, close }: {
  shift: Shift; terminal: Terminal; cashier: string; settings: Settings;
  online?: boolean | null; outboxCount?: number;
  print: (receipt: PrintableReceipt) => Promise<void>;
  onClosed: () => void; close: () => void;
}) {
  const [counts, setCounts] = useState<Record<number, string>>({});
  const [report, setReport] = useState<ShiftReport | null>(null);
  const [closing, setClosing] = useState(false);
  const [expected, setExpected] = useState(shift.expectedCash);
  const submit = useSubmit();
  const notes = countNotes(counts);
  const counted = totalNotes(notes);
  const variance = counted - expected;

  useEffect(() => {
    const controller = new AbortController();
    const refresh = () => posApi<{ shift: Shift | null }>("shifts/current?terminalId=" + encodeURIComponent(terminal.id), undefined, controller.signal)
      .then(data => { if (data.shift) setExpected(data.shift.expectedCash); }).catch(() => {});
    void refresh();
    const timer = setInterval(refresh, 5000);
    return () => { controller.abort(); clearInterval(timer); };
  }, [terminal.id]);

  const showReport = async () => setReport(await posApi(`shifts/${shift.id}/report?type=X`));
  const printReport = (value: ShiftReport) => print(buildShiftReportReceipt(value, terminal.name, cashier));
  const finish = () => { if (report?.type === "Z") onClosed(); close(); };

  const closeBlockedReason = online === false
    ? "Closing a shift requires an internet connection."
    : outboxCount > 0
      ? `Sync all ${outboxCount} pending or failed offline items before closing the shift.`
      : "";

  return <PosDialog title={report ? `${report.type} report` : closing ? "Close shift" : "Shift"} close={() => { if (!submit.busy) finish(); }}>
    <div className="register-stack">
      {!report && !closing && <>
        <div className="tender-total"><span>Expected in drawer</span><strong>{money(expected)}</strong></div>
        {closeBlockedReason && <RegisterError message={closeBlockedReason}/>}
        <div className="register-choices">
          <button type="button" onClick={() => void submit.run(showReport)} disabled={submit.busy || online === false}><Clock3 size={20}/>X report</button>
          <button type="button" className="primary" onClick={() => setClosing(true)} disabled={Boolean(closeBlockedReason)}>Close shift</button>
        </div>
      </>}
      {closing && !report && <form className="register-stack" onSubmit={event => {
        event.preventDefault();
        void submit.run(async () => {
          const result = await posApi<{ zReport: ShiftReport }>("shifts/close", {
            terminalId: terminal.id, shiftId: shift.id, countedCash: notes,
          });
          setReport(result.zReport);
          await printReport(result.zReport);
        });
      }}>
        <Denominations denominations={settings.cashDenominations} counts={counts} setCounts={setCounts}/>
        <div className="count-summary">
          <div><span>Expected</span><strong>{money(expected)}</strong></div>
          <div><span>Counted</span><strong>{money(counted)}</strong></div>
          <div className={variance ? "negative" : "positive"}><span>Variance</span><strong data-testid="shift-variance">{money(variance)}</strong></div>
        </div>
        <RegisterError message={closeBlockedReason || submit.error}/>
        <button type="submit" className="primary" disabled={submit.busy || Boolean(closeBlockedReason)}>Close shift & print Z report</button>
      </form>}
      {report && <>
        <dl className="report-rows">{buildShiftReportReceipt(report, terminal.name, cashier).report!.rows.map(([name, value], index) =>
          <div key={index}><dt>{name}</dt><dd className={name === "Variance" && report.variance ? "negative" : ""}>{value}</dd></div>)}</dl>
        <div className="register-choices">
          <button type="button" onClick={() => void submit.run(() => printReport(report))} disabled={submit.busy}><Printer size={18}/>Print {report.type} report</button>
          <button type="button" className="primary" onClick={report.type === "Z" ? finish : () => setReport(null)} disabled={submit.busy}>
            {report.type === "Z" ? "Done" : "Back to shift"}
          </button>
        </div>
      </>}
      <RegisterError message={submit.error}/>
    </div>
  </PosDialog>;
}
