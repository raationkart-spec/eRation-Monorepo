"use client";

import { useEffect, useState, type ReactNode } from "react";
import type { RoundOffMode } from "@/lib/billing/totals";
import type { ScalePrefixes } from "@/lib/pos/scaleBarcode";
import type { ReceiptData } from "@/lib/types";
import type { PrintableReceipt } from "@/lib/pos/usePrinter";
import { expandQuery, scoreMatch } from "@/lib/search/synonyms";
import type { Barcode, PosProduct } from "./usePosCart";

export const money = (paise: number) => (paise / 100).toLocaleString("en-IN", { style: "currency", currency: "INR" });
export const qty = (milli: number) => (milli / 1000).toLocaleString("en-IN", { maximumFractionDigits: 3 });
export function parseAmount(raw: string, precision = 2) {
  if (!new RegExp(`^\\d*(?:\\.\\d{0,${precision}})?$`).test(raw.trim()) || !/\d/.test(raw)) return null;
  const amount = Math.round(Number(raw) * 10 ** precision);
  return amount <= 2_147_483_647 ? amount : null;
}

export type Terminal = { id: string; name: string; storeId: string };
export type Shift = { id: string; cashierId: string; openedAt: string; expectedCash: number; terminalId: string; terminal?: Terminal };
export type Staff = { id: string; name: string; role: "ADMIN" | "MANAGER" | "CASHIER" };
export type Settings = {
  roundOffMode: RoundOffMode; upiVpa: string | null; cashDenominations: number[]; pettyCategories: string[];
  pettyPayoutMaxWithoutApproval: number; shortChangeMaxWriteOff: number;
  storeName?: string | null; storeAddress?: string | null; storePhone?: string | null;
  fssai?: string | null; footerLines?: string[];
};
export const defaults: Settings = {
  roundOffMode: "NONE", upiVpa: null, cashDenominations: [2000, 500, 200, 100, 50, 20, 10, 5, 2, 1],
  pettyCategories: ["tea", "transport", "labour", "cleaning", "loading/unloading", "donation", "misc"],
  pettyPayoutMaxWithoutApproval: 5000, shortChangeMaxWriteOff: 500,
};
export type RegisterSettings = {
  permissions: string[]; config: Partial<Settings> | null; staff: Staff[];
};
export type RegisterReceipt = ReceiptData & PrintableReceipt & { dueAmount?: number };
export type Approval = { approverId: string; pin: string };


export class ApiError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

export async function posApi<T>(path: string, body?: object, signal?: AbortSignal): Promise<T> {
  const response = await fetch("/api/admin/pos/" + path, {
    cache: "no-store", signal,
    ...(body === undefined ? {} : { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
  });
  const data = await response.json().catch(() => null);
  if (!response.ok || !data) throw new ApiError(response.status, data?.error || `Request failed (HTTP ${response.status})`);
  return data;
}

export function useRegisterStatus() {
  const [online, setOnline] = useState<boolean | null>(null);
  useEffect(() => {
    let active = true;
    let pending: AbortController | undefined;
    function check() {
      pending?.abort();
      if (!navigator.onLine) {
        setOnline(false);
        return;
      }
      const request = new AbortController();
      pending = request;
      fetch("/api/health", { cache: "no-store", signal: AbortSignal.any([request.signal, AbortSignal.timeout(7000)]) })
        .then(response => { if (active && !request.signal.aborted) setOnline(response.ok && navigator.onLine); })
        .catch(() => { if (active && !request.signal.aborted) setOnline(false); });
    }
    check();
    const interval = setInterval(check, 15000);
    for (const event of ["online", "offline", "focus"]) window.addEventListener(event, check);
    return () => {
      active = false;
      pending?.abort();
      clearInterval(interval);
      for (const event of ["online", "offline", "focus"]) window.removeEventListener(event, check);
    };
  }, []);
  return online;
}

export type ScanMatch = { product: PosProduct; barcode?: Barcode; scale?: { qtyMilli?: number; amount?: number } };
export function useCatalog(storeId?: string) {
  const [products, setProducts] = useState<PosProduct[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    if (!storeId) { setLoading(false); return; }
    const offline = typeof window !== "undefined" ? window.quickcartDesktop?.offline : undefined;
    let request: AbortController | undefined;
    let cancelled = false;
    async function sync() {
      if (offline) {
        try {
          const local = (await offline.getCatalog()) as PosProduct[];
          if (cancelled) return;
          if (local.length > 0) {
            setProducts([...local].sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0) || a.name.localeCompare(b.name)));
            setError("");
            setLoading(false);
            return;
          }
        } catch {
          // fall through to API if local catalog read fails
        }
      }
      if (request) return;
      const controller = new AbortController();
      request = controller;
      try {
        const all: PosProduct[] = [];
        let cursor: string | null = null;
        do {
          const data: { products: PosProduct[]; nextCursor: string | null } = await posApi(
            "products?all=true&storeId=" + encodeURIComponent(storeId!) + (cursor ? "&cursor=" + encodeURIComponent(cursor) : ""), undefined, controller.signal,
          );
          all.push(...data.products);
          cursor = data.nextCursor;
        } while (cursor);
        setProducts(all.sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name)));
        setError("");
      } catch (error) {
        if (!controller.signal.aborted) setError((error as Error).message);
      } finally {
        if (!controller.signal.aborted) setLoading(false);
        request = undefined;
      }
    }
    void sync();
    const unsubOffline = offline?.onSyncEvent((evt) => {
      if (evt.type === "catalog-updated" || evt.type === "sale-synced") {
        void sync();
      }
    });
    const interval = setInterval(sync, 300_000);
    window.addEventListener("focus", sync);
    window.addEventListener("online", sync);
    return () => {
      cancelled = true;
      unsubOffline?.();
      request?.abort();
      clearInterval(interval);
      window.removeEventListener("focus", sync);
      window.removeEventListener("online", sync);
    };
  }, [storeId, revision]);
  return { products, loading, error, refresh: () => setRevision(value => value + 1) };
}

export function buildCatalogIndex(products: PosProduct[]) {
  const codes = new Map<string, ScanMatch[]>();
  const prefixes = new Map<string, Set<PosProduct>>();
  for (const product of products) {
    const locations = new Map<string, Barcode | undefined>(product.barcodes.map(barcode => [barcode.code.toLowerCase(), barcode]));
    for (const code of [product.barcode, product.itemCode]) {
      if (code && !locations.has(code.toLowerCase())) locations.set(code.toLowerCase(), undefined);
    }
    for (const [code, barcode] of locations) {
      const entry = { product, barcode };
      const matches = codes.get(code);
      if (matches) matches.push(entry);
      else codes.set(code, [entry]);
    }
    for (const word of [product.name, product.slug, ...locations.keys()].join(" ").toLowerCase().split(/[^\p{L}\p{N}]+/u)) {
      for (let length = 1; length <= Math.min(3, word.length); length++) {
        const prefix = word.slice(0, length);
        if (!prefixes.has(prefix)) prefixes.set(prefix, new Set());
        prefixes.get(prefix)!.add(product);
      }
    }
  }
  return { codes, prefixes };
}

export function searchCatalog(products: PosProduct[], index: ReturnType<typeof buildCatalogIndex>, query: string, category: string) {
  const matchesCategory = (product: PosProduct) => !category || product.categorySlug === category;
  if (!query) return products.filter(matchesCategory).slice(0, 60);
  const terms = expandQuery(query);
  const matches = new Set<PosProduct>();
  for (const term of [query.toLowerCase(), ...terms]) {
    for (const product of index.prefixes.get(term.slice(0, 3)) ?? []) matches.add(product);
  }
  return [...matches].filter(matchesCategory)
    .map(product => ({ product, score: Math.max(product.name.toLowerCase().startsWith(query.toLowerCase()) ? 105 : 0, scoreMatch(product, terms)) }))
    .filter(match => match.score > 0).sort((a, b) => b.score - a.score)
    .slice(0, 60).map(match => match.product);
}

export function getScalePrefixes(): ScalePrefixes | undefined {
  const weight = localStorage.getItem("quickcart.pos.scale.weight") ?? "21";
  const price = localStorage.getItem("quickcart.pos.scale.price") ?? "22";
  if (!/^\d{2}$/.test(weight) || !/^\d{2}$/.test(price) || weight === price) return undefined;
  return { [weight]: "weight", [price]: "price" };
}

export type SurfaceProps = { close: () => void; title: string; children: ReactNode };
