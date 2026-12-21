"use client";

import { useEffect, useState, type ReactNode } from "react";
import { Banknote, CircleHelp, Clock3, History, Languages, Monitor, Plus, ReceiptText, RotateCcw,
  Settings, ShoppingBag, Store, Wallet, UserRound } from "lucide-react";
import type { Language, Translate } from "@/app/admin/pos/strings";
import type { Bill } from "./usePosCart";
import type { Shift, Terminal } from "./register";

export type HeaderAction = "petty" | "movements" | "recent" | "returns" | "online" | "shift" | "switch" | "help" | "settings" | "outbox";

function ShiftTimer({ opened }: { opened: string }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const timer = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(timer); }, []);
  const duration = Math.max(0, Math.floor((now - new Date(opened).getTime()) / 1000));
  return <time>{[Math.floor(duration / 3600), Math.floor(duration / 60) % 60, duration % 60].map(value => String(value).padStart(2, "0")).join(":")}</time>;
}

export function RegisterHeader({ t, language, setLanguage, terminal, cashier, shift, online, held, pending, active, queue,
  offlineSync, canReturn, canPetty, canMove, action, recall, hold, display, drawer, end, focusSearch }: {
  t: Translate; language: Language; setLanguage: () => void; terminal?: Terminal; cashier: string; shift: Shift | null;
  online: boolean | null; held: Bill[]; pending: number; active: Bill; queue: number;
  offlineSync?: { pending: number; deadLetters: number; reauthRequired?: boolean } | null;
  canReturn: boolean; canPetty: boolean;
  canMove: boolean; action: (action: HeaderAction) => void; recall: (id: string) => void; hold: () => void;
  display: () => void; focusSearch: () => void; drawer?: () => void; end?: ReactNode;
}) {
  return <header className="register-header">
    <div className="register-identity">
      <div className="register-brand"><Store size={22}/></div>
      <div><strong>{terminal?.name ?? t("register")}</strong><span>{cashier}</span></div>
      {shift && <div className="shift-timer"><Clock3 size={16}/><ShiftTimer opened={shift.openedAt}/></div>}
      <div className={`network ${online === true ? "is-online" : online === false ? "is-offline" : ""}`} role="status">
        <i/>{online === true ? t("online") : online === false ? t("offline") : t("checking")}
      </div>
      {pending > 0 && <div className="sync-count" role="status">{pending} pending {pending === 1 ? "checkout" : "checkouts"}</div>}
      {offlineSync && (
        <button type="button" className="sync-count" onClick={() => action("outbox")} title="Inspect offline sync queue">
          {offlineSync.reauthRequired
            ? "Re-login needed to sync"
            : offlineSync.pending > 0 || offlineSync.deadLetters > 0
            ? `${offlineSync.pending} pending · ${offlineSync.deadLetters} failed`
            : "Offline sync ready"}
        </button>
      )}
      <div className="header-end">
        <button type="button" onClick={() => action("switch")}><UserRound size={17}/><span>Switch cashier</span></button>
        <button type="button" onClick={setLanguage} aria-label="Toggle Hindi and English"><Languages size={18}/>{language ? "EN" : "हिंदी"}</button>
        <button type="button" aria-label={t("shortcuts")} onClick={() => action("help")}><CircleHelp size={20}/></button>
        <button type="button" aria-label="Register settings" onClick={() => action("settings")}><Settings size={20}/></button>
        {end}
      </div>
    </div>
    {shift && <div className="register-actions">
      {canPetty && <button type="button" onClick={() => action("petty")}><Wallet size={18}/>{t("payout")} <kbd>F11</kbd></button>}
      {canMove && <button type="button" onClick={() => action("movements")}><Banknote size={19}/>{t("movements")}</button>}
      <button type="button" onClick={() => action("recent")}><History size={18}/>{t("recent")}</button>
      {canReturn && <button type="button" onClick={() => action("returns")}><RotateCcw size={17}/>{t("returns")} <kbd>F8</kbd></button>}
      <button type="button" onClick={() => action("online")}><ShoppingBag size={18}/>{t("orders")}{queue > 0 && <b className="order-count">{queue}</b>}</button>
      {drawer && <button type="button" onClick={drawer}><Banknote size={18}/>{t("drawer")}</button>}
      <button type="button" onClick={display}><Monitor size={18}/>{t("display")}</button>
      <button type="button" onClick={() => action("shift")}><Clock3 size={18}/>{t("shift")}</button>
    </div>}
    {shift && <div className="bill-tabs">
      <button type="button" className="current-tab" onClick={focusSearch} aria-current="true" aria-label={t("basket")}><ReceiptText size={18}/>{t("basket")}</button>
      {held.map((bill, index) => <button type="button" className="held-tab" key={bill.id} onClick={() => recall(bill.id)}>
        {bill.customer?.name || `Held ${index + 1}`} <span>{bill.lines.length}</span>
      </button>)}
      <button type="button" className="hold-tab" disabled={!active.lines.length} onClick={hold}><Plus size={17}/>{t("hold")} <kbd>F6</kbd></button>
    </div>}
  </header>;
}
