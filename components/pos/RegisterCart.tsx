"use client";

import { ChevronRight, Minus, Plus, ReceiptText, Trash2, UserRound } from "lucide-react";
import type { ComputeBillResult as BillResult } from "@/lib/billing/totals";
import type { Translate } from "@/app/admin/pos/strings";
import { money, qty } from "./register";
import { lineRate, type Bill, type CartLine } from "./usePosCart";

export function lineStep(line: CartLine) {
  return line.barcode?.unitMultiplierMilli ?? (line.product.isLoose ? line.product.qtyStepMilli : 1000);
}
export function lineQuantity(line: CartLine) {
  return `${qty(line.qtyMilli)} ${line.product.isLoose ? line.product.uom.toLowerCase() : "pc"}`;
}

export function RegisterCart({ t, bill, amounts, selected, onSelect, onQuantity, onEditQuantity, openCustomer, openPay, openDiscount,
  pending, online, allowOffline = false, invalid }: {
  t: Translate; bill: Bill; amounts: BillResult | null; selected: string; onSelect: (id: string) => void;
  onQuantity: (line: CartLine, qtyMilli: number) => void; onEditQuantity: (line: CartLine) => void; openCustomer: () => void;
  openPay: () => void; openDiscount: () => void; pending: boolean; online: boolean | null; allowOffline?: boolean; invalid: string;
}) {
  return <aside className="register-cart" aria-label={t("basket")}>
    <header className="cart-header">
      <div><h2>{t("basket")}</h2><span>{bill.lines.length} {t("items").toLowerCase()}</span></div>
      <button type="button" onClick={openDiscount} disabled={!bill.lines.length || pending}>{t("discounts")} <kbd>F5</kbd></button>
    </header>
    <button type="button" className="customer-chip" onClick={openCustomer} disabled={pending}>
      <UserRound size={21}/><span>{bill.customer?.name ?? t("walkIn")}{bill.customer?.phone && <small>{bill.customer.phone}</small>}</span><kbd>F3</kbd>
    </button>
    <div className="cart-columns" aria-hidden><span>{t("item")}</span><span>{t("quantity")}</span><span>Amount</span></div>
    <div className="cart-lines">
      {!bill.lines.length && <div className="empty-cart"><div><ReceiptText size={28}/></div><p>{t("empty")}</p></div>}
      {bill.lines.map((line, index) => {
        const rate = lineRate(line);
        const detail = line.batch ? line.batch.batchNo : line.product.isLoose ? `per ${line.product.uom.toLowerCase()}` : line.barcode?.unitMultiplierMilli && line.barcode.unitMultiplierMilli !== 1000 ? "pack" : "each";
        return <div key={line.id} data-line-id={line.id} className={`cart-line ${selected === line.id ? "is-selected" : ""}`} onClick={() => onSelect(line.id)}>
          <div className="cart-line-name"><strong>{line.product.name}</strong><small>{money(rate.unitPrice)} · {detail}</small></div>
          <div className="stepper">
            <button type="button" aria-label={`Decrease ${line.product.name}`} disabled={pending} onClick={() => onQuantity(line, line.qtyMilli - lineStep(line))}><Minus size={16}/></button>
            <button type="button" aria-label={`Edit quantity for ${line.product.name}`} disabled={pending} onClick={() => onEditQuantity(line)}>{lineQuantity(line)}</button>
            <button type="button" aria-label={`Increase ${line.product.name}`} disabled={pending} onClick={() => onQuantity(line, line.qtyMilli + lineStep(line))}><Plus size={16}/></button>
          </div>
          <div className="line-right"><strong>{money(amounts?.lines[index]?.net ?? 0)}</strong>
            <button type="button" aria-label={`Remove ${line.product.name}`} disabled={pending} onClick={() => onQuantity(line, 0)}><Trash2 size={16}/></button>
          </div>
        </div>;
      })}
    </div>
    <footer className="bill-summary">
      <div className="bill-metrics">
        <div><span>{t("items")}</span><strong>{bill.lines.length}</strong></div>
        <div><span>{t("quantity")}</span><strong>{qty(bill.lines.reduce((sum, line) => sum + line.qtyMilli, 0))}</strong></div>
        <div><span>{t("savings")}</span><strong className="positive">{money(amounts?.mrpSavings ?? 0)}</strong></div>
        <div><span>{t("adjustment")}</span><strong>{money(amounts?.roundOff ?? 0)}</strong></div>
      </div>
      {invalid && <p className="register-error" role="alert">{invalid}</p>}
      <div className="bill-payable"><span>{t("payable")}</span><strong data-testid="payable">{money(amounts?.payable ?? 0)}</strong></div>
      <button type="button" className="primary pay-button" onClick={openPay} disabled={!bill.lines.length || !amounts || (online === false && !allowOffline)}>
        <span>{pending ? "Retry payment" : t("pay")}</span><kbd>F9</kbd><ChevronRight size={22}/>
      </button>
    </footer>
  </aside>;
}
