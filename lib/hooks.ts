"use client";
import { availableStockMilli, MILLI_PER_UNIT } from "@/lib/inventory/quantity";
import { useCart, useCatalog } from "./store";
import type { Product } from "./types";

export interface CartLine {
  product: Product;
  quantity: number;
  qtyMilli: number;
  unitPrice: number;
  lineTotal: number;
  mrpTotal: number;
  dealId?: string;
}

export interface CartComputed {
  lines: CartLine[];
  itemCount: number;
  subtotal: number;
  mrpTotal: number;
  savings: number;
  deliveryFee: number;
  freeDeliveryAbove: number;
  platformFee: number;
  total: number;
  hasIssues: boolean;
}

export function useCartComputed(): CartComputed {
  const items = useCart((s) => s.items);
  const products = useCatalog((s) => s.products);
  const config = useCatalog((s) => s.config);
  const flashDeals = useCatalog((s) => s.flashDeals);

  const now = Date.now();

  const lines: CartLine[] = items
    .map((i): CartLine | null => {
      const product = products.find((p) => p.id === i.productId) ?? i.productSnapshot;
      if (!product) return null;

      const deal = i.dealId
        ? flashDeals.find(
            (d) =>
              d.id === i.dealId &&
              d.productId === i.productId &&
              new Date(d.endsAt).getTime() > now
          )
        : undefined;
      const unitPrice = deal
        ? deal.salePrice
        : typeof i.overridePrice === "number"
        ? i.overridePrice
        : product.price;

      const qtyMilli =
        i.qtyMilli ?? Math.round((i.quantity || 1) * MILLI_PER_UNIT);
      const lineTotal = product.isLoose
        ? Math.round((unitPrice * qtyMilli) / MILLI_PER_UNIT)
        : unitPrice * i.quantity;
      const mrpTotal = product.isLoose
        ? Math.round((product.mrp * qtyMilli) / MILLI_PER_UNIT)
        : product.mrp * i.quantity;

      return {
        product,
        quantity: i.quantity,
        qtyMilli,
        unitPrice,
        lineTotal,
        mrpTotal,
        dealId: deal?.id,
      };
    })
    .filter((x): x is CartLine => x !== null);

  const subtotal = lines.reduce((n, l) => n + l.lineTotal, 0);
  const mrpTotal = lines.reduce((n, l) => n + l.mrpTotal, 0);
  const savings = Math.max(0, mrpTotal - subtotal);
  const itemCount = lines.reduce(
    (n, l) => n + (l.product.isLoose ? 1 : Math.max(1, Math.round(l.quantity))),
    0
  );
  const freeDeliveryAbove = config.free_delivery_above;
  const deliveryFee =
    subtotal === 0 || subtotal >= freeDeliveryAbove ? 0 : config.delivery_fee;
  const platformFee = subtotal === 0 ? 0 : config.platform_fee ?? 0;
  const total = subtotal + deliveryFee + platformFee;
  const hasIssues = lines.some(
    (l) => !l.product.isActive || availableStockMilli(l.product) < l.qtyMilli
  );

  return {
    lines,
    itemCount,
    subtotal,
    mrpTotal,
    savings,
    deliveryFee,
    freeDeliveryAbove,
    platformFee,
    total,
    hasIssues,
  };
}
