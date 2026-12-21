import { addTenderedNote, applyShortChange, computeChange } from "@/lib/billing/cash";

export type Method = "CASH" | "UPI" | "CARD" | "CREDIT";
export const methods: Method[] = ["CASH", "UPI", "CARD", "CREDIT"];
export type Tender = { amounts: Record<Method, number>; received: number | null; give: number | null; split: boolean };
export type TenderAction =
  | { type: "select"; method: Method; total: number }
  | { type: "split" }
  | { type: "amount"; method: Method; amount: number }
  | { type: "note"; amount: number }
  | { type: "received" | "give"; amount: number | null };
const empty = { CASH: 0, UPI: 0, CARD: 0, CREDIT: 0 };

export function initialTender(total: number): Tender {
  return { amounts: { ...empty, CASH: total }, received: null, give: null, split: false };
}

export function tenderReducer(state: Tender, action: TenderAction): Tender {
  switch (action.type) {
    case "select": return { ...initialTender(0), amounts: { ...empty, [action.method]: action.total } };
    case "split": return { ...state, split: true };
    case "amount": return { ...state, give: null, amounts: { ...state.amounts, [action.method]: action.amount } };
    case "note": return { ...state, give: null, received: addTenderedNote(state.received ?? 0, action.amount) };
    case "received": return { ...state, give: null, received: action.amount };
    case "give": return { ...state, give: action.amount };
  }
}

export function tenderTotals(state: Tender, total: number, cap: number) {
  const cash = state.amounts.CASH;
  const remaining = total - methods.reduce((sum, method) => sum + state.amounts[method], 0);
  const cashReady = !cash || (state.received !== null && state.received >= cash);
  const change = cash && cashReady ? computeChange({ payable: cash, tendered: state.received! }).change : null;
  let writeOff = 0;
  let valid = remaining === 0 && cashReady;
  if (state.give !== null && change !== null) {
    try { writeOff = applyShortChange({ change, giveAmount: state.give, maxWriteOff: cap }); }
    catch { valid = false; }
  }
  return { remaining, change, writeOff, valid };
}
