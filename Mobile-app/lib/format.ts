import type { CartItem, OrderStatus, Product, ProductUom } from "./types";

const UOM_LABELS: Record<ProductUom, string> = {
  PCS: "pc",
  KG: "kg",
  G: "g",
  L: "L",
  ML: "ml",
  PACK: "pack",
  BOX: "box",
  DOZEN: "dozen",
};

/**
 * Quantity step in base units (e.g. 0.25 for 250g loose item, 1 for discrete).
 */
export function getProductStep(product?: Product): number {
  if (!product?.isLoose) return 1;
  const milli = product.qtyStepMilli && product.qtyStepMilli > 0 ? product.qtyStepMilli : 250;
  return milli / 1000;
}

/**
 * Available stock in base units (kg/L/pcs). Falls back to 20 when stock fields are absent.
 */
export function getProductAvailableStock(product?: Product): number {
  if (!product) return 20;
  if (typeof product.stockMilli === "number") {
    return Math.max(0, product.stockMilli / 1000);
  }
  if (typeof product.stockQty === "number") {
    return Math.max(0, product.stockQty);
  }
  return 20;
}

export function getProductMaxCartQty(product?: Product): number {
  return Math.min(20, getProductAvailableStock(product));
}

export function isProductOutOfStock(product: Product): boolean {
  if (product.availability) return product.availability === "OUT_OF_STOCK";
  if (product.isAvailable === false) return true;
  if (typeof product.stockMilli === "number") return product.stockMilli <= 0;
  if (typeof product.stockQty === "number") return product.stockQty <= 0;
  return false;
}

export function isProductLowStock(product: Product): boolean {
  if (isProductOutOfStock(product)) return false;
  if (typeof product.stockMilli === "number" && typeof product.lowStockMilli === "number") {
    return product.stockMilli > 0 && product.stockMilli <= product.lowStockMilli;
  }
  if (typeof product.stockQty === "number" && typeof product.lowStockThreshold === "number") {
    return product.stockQty > 0 && product.stockQty <= product.lowStockThreshold;
  }
  return false;
}

export function getUomLabel(uom?: ProductUom): string {
  if (!uom) return "unit";
  return UOM_LABELS[uom] || uom.toLowerCase();
}

/**
 * Formats unit label or loose price-per-unit (e.g. "₹48 / kg" for loose, or product.unit).
 */
export function formatProductUnit(product: Product): string {
  if (product.isLoose && product.uom) {
    return `${formatMoney(product.price)} / ${getUomLabel(product.uom)}`;
  }
  return product.unit;
}

/**
 * Formats a cart quantity for display (e.g. "250 g", "1.25 kg", or "2").
 */
export function formatCartQty(quantity: number, product?: Product): string {
  if (!product?.isLoose) {
    return String(quantity);
  }
  const uom = product.uom;
  const rounded = Math.round(quantity * 1000) / 1000;
  if (uom === "KG" || !uom) {
    if (rounded < 1) return `${Math.round(rounded * 1000)} g`;
    return `${rounded} kg`;
  }
  if (uom === "L") {
    if (rounded < 1) return `${Math.round(rounded * 1000)} ml`;
    return `${rounded} L`;
  }
  return `${rounded} ${getUomLabel(uom)}`;
}

export function formatStepLabel(product: Product): string {
  return formatCartQty(getProductStep(product), product);
}

export function getCartBadgeCount(items: CartItem[]): number {
  return items.reduce((acc, item) => {
    if (item.product?.isLoose) return acc + 1;
    return acc + Math.max(1, Math.round(item.quantity));
  }, 0);
}

/**
 * Format money in paise to Indian Rupees formatted string (e.g. 14900 -> ₹149)
 */
export function formatMoney(paise: number): string {
  const rupees = (paise || 0) / 100;
  return `₹${rupees.toLocaleString("en-IN", {
    maximumFractionDigits: rupees % 1 === 0 ? 0 : 2,
    minimumFractionDigits: rupees % 1 === 0 ? 0 : 2,
  })}`;
}

/**
 * Calculate discount percentage between MRP and Price
 */
export function discountPercent(mrp: number, price: number): number {
  if (!mrp || mrp <= price) return 0;
  return Math.round(((mrp - price) / mrp) * 100);
}

/**
 * Order status configuration for labels, colors, and badge styles
 */
export const ORDER_STATUS_CONFIG: Record<
  OrderStatus,
  { label: string; bg: string; text: string; dot: string }
> = {
  PLACED: {
    label: "Order Placed",
    bg: "#eff6ff",
    text: "#1d4ed8",
    dot: "#3b82f6",
  },
  CONFIRMED: {
    label: "Confirmed",
    bg: "#faf5ff",
    text: "#7e22ce",
    dot: "#a855f7",
  },
  PACKED: {
    label: "Packed & Ready",
    bg: "#fff7ed",
    text: "#c2410c",
    dot: "#f97316",
  },
  OUT_FOR_DELIVERY: {
    label: "Out for Delivery",
    bg: "#fefce8",
    text: "#a16207",
    dot: "#eab308",
  },
  DELIVERED: {
    label: "Delivered",
    bg: "#f0fdf4",
    text: "#15803d",
    dot: "#22c55e",
  },
  CANCELLED: {
    label: "Cancelled",
    bg: "#fef2f2",
    text: "#b91c1c",
    dot: "#ef4444",
  },
};

export function formatDate(isoString?: string): string {
  if (!isoString) return "";
  const d = new Date(isoString);
  return d.toLocaleDateString("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}
