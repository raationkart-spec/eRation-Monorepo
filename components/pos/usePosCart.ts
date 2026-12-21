"use client";

import { useEffect, useReducer } from "react";
import type { DiscountInput as Discount } from "@/lib/billing/totals";

export type Barcode = { id: string; code: string; unitMultiplierMilli: number; priceOverride: number | null };
export type PosProduct = {
  id: string; name: string; slug: string; mrp: number; price: number; stockMilli: number;
  qtyStepMilli: number; isLoose: boolean; trackBatch: boolean; uom: string; unit: string;
  emoji: string | null; barcode: string | null; itemCode: string | null; categorySlug: string; sortOrder: number;
  barcodes: Barcode[];
  category?: { name: string };
  imageUrl?: string | null;
};
export type Batch = { id: string; batchNo: string; mrp: number; qtyMilli: number; expiryDate: string | null };
export type Customer = { id: string; name: string; phone: string | null; balance: number; creditLimit: number | null; tokens?: number };
export type CartLine = {
  id: string; product: PosProduct; qtyMilli: number; barcode?: Barcode; batch?: Batch;
  priceOverride?: number; lineDiscount?: Discount;
};
export type Bill = { id: string; lines: CartLine[]; customer?: Customer; discount?: Discount };
export type Cart = { active: Bill; held: Bill[]; loaded: boolean };
export type CartAction =
  | { type: "restore"; state: Cart }
  | { type: "add"; line: CartLine }
  | { type: "line"; id: string; patch: Partial<Pick<CartLine, "qtyMilli" | "priceOverride" | "lineDiscount">> }
  | { type: "customer"; customer?: Customer }
  | { type: "discount"; discount?: Discount }
  | { type: "hold" | "complete"; nextId: string }
  | { type: "recall"; id: string };

export const blankBill = (id: string): Bill => ({ id, lines: [] });

export function posCartReducer(state: Cart, action: CartAction): Cart {
  const { active, held } = state;
  switch (action.type) {
    case "restore": return action.state;
    case "add": {
      const existing = active.lines.find(line => line.id === action.line.id);
      const lines = existing
        ? active.lines.map(line => line.id === existing.id ? { ...line, qtyMilli: line.qtyMilli + action.line.qtyMilli } : line)
        : [...active.lines, action.line];
      return { ...state, active: { ...active, lines } };
    }
    case "line": return {
      ...state, active: { ...active, lines: active.lines
        .map(line => line.id === action.id ? { ...line, ...action.patch } : line)
        .filter(line => line.qtyMilli > 0) },
    };
    case "customer": return { ...state, active: { ...active, customer: action.customer } };
    case "discount": return { ...state, active: { ...active, discount: action.discount } };
    case "hold": return active.lines.length
      ? { ...state, active: blankBill(action.nextId), held: [...held, active] } : state;
    case "recall": {
      const selected = held.find(bill => bill.id === action.id);
      if (!selected) return state;
      return { ...state, active: selected, held: [...held.filter(bill => bill.id !== action.id), ...(active.lines.length ? [active] : [])] };
    }
    case "complete": return { ...state, active: blankBill(action.nextId) };
  }
}

export function lineRate(line: CartLine) {
  const mrp = line.batch?.mrp ?? line.product.mrp;
  const pack = line.barcode;
  if (line.priceOverride !== undefined) return { mrp, unitPrice: line.priceOverride, pricePerQtyMilli: 1000 };
  if (pack && pack.priceOverride !== null) {
    return pack.priceOverride * 1000 <= mrp * pack.unitMultiplierMilli
      ? { mrp, unitPrice: pack.priceOverride, pricePerQtyMilli: pack.unitMultiplierMilli }
      : { mrp, unitPrice: mrp, pricePerQtyMilli: 1000 };
  }
  return { mrp, unitPrice: Math.min(mrp, line.product.price), pricePerQtyMilli: 1000 };
}

export function usePosCart(scope: string) {
  const key = "quickcart.pos.cart.v1." + scope;
  const [state, dispatch] = useReducer(posCartReducer, { active: blankBill(""), held: [], loaded: false });
  useEffect(() => {
    let cancelled = false;
    let saved: Cart | undefined;
    try { saved = JSON.parse(localStorage.getItem(key) ?? "null") ?? undefined; } catch {}
    const offline = typeof window !== "undefined" ? window.quickcartDesktop?.offline : undefined;
    if (!offline) {
      dispatch({ type: "restore", state: { active: saved?.active ?? blankBill(crypto.randomUUID()), held: saved?.held ?? [], loaded: true } });
      return;
    }
    offline.listHeldBills()
      .then((rows) => {
        if (cancelled) return;
        const heldFromDb = rows
          .map((row) => row.payload as Bill)
          .filter((bill) => bill && Array.isArray(bill.lines));
        dispatch({
          type: "restore",
          state: {
            active: saved?.active ?? blankBill(crypto.randomUUID()),
            held: heldFromDb.length > 0 ? heldFromDb : (saved?.held ?? []),
            loaded: true,
          },
        });
      })
      .catch(() => {
        if (cancelled) return;
        dispatch({ type: "restore", state: { active: saved?.active ?? blankBill(crypto.randomUUID()), held: saved?.held ?? [], loaded: true } });
      });
    return () => { cancelled = true; };
  }, [key]);
  useEffect(() => {
    if (!state.loaded) return;
    try { localStorage.setItem(key, JSON.stringify(state)); } catch {}
  }, [key, state]);

  const wrappedDispatch = (action: CartAction) => {
    const offline = typeof window !== "undefined" ? window.quickcartDesktop?.offline : undefined;
    if (offline) {
      if (action.type === "hold" && state.active.lines.length) {
        void offline.saveHeldBill({
          id: state.active.id,
          label: state.active.customer?.name || null,
          payload: state.active,
        }).catch(() => {});
      } else if (action.type === "recall") {
        void offline.deleteHeldBill(action.id).catch(() => {});
        if (state.active.lines.length) {
          void offline.saveHeldBill({
            id: state.active.id,
            label: state.active.customer?.name || null,
            payload: state.active,
          }).catch(() => {});
        }
      }
    }
    dispatch(action);
  };

  return [state, wrappedDispatch] as const;
}
