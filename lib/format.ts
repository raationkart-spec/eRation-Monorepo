// Money is stored in paise (integer). Display in ₹.

export function formatMoney(paise: number): string {
  const rupees = paise / 100;
  return `₹${rupees.toLocaleString("en-IN", {
    minimumFractionDigits: Number.isInteger(rupees) ? 0 : 2,
    maximumFractionDigits: 2,
  })}`;
}

export function discountPercent(mrp: number, price: number): number {
  if (mrp <= 0 || price >= mrp) return 0;
  return Math.round(((mrp - price) / mrp) * 100);
}

export function formatDate(iso: string): string {
  return new Intl.DateTimeFormat("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "Asia/Kolkata",
  }).format(new Date(iso));
}

export function formatDateTime(iso: string): string {
  return new Intl.DateTimeFormat("en-IN", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Asia/Kolkata",
  }).format(new Date(iso));
}

export const ORDER_STATUS_LABEL: Record<string, string> = {
  PLACED: "Placed",
  CONFIRMED: "Confirmed",
  PACKED: "Packed",
  OUT_FOR_DELIVERY: "Out for delivery",
  DELIVERED: "Delivered",
  CANCELLED: "Cancelled",
};

export const ORDER_STATUS_COLOR: Record<string, string> = {
  PLACED: "bg-blue-100 text-blue-700",
  CONFIRMED: "bg-violet-100 text-violet-700",
  PACKED: "bg-amber-100 text-amber-700",
  OUT_FOR_DELIVERY: "bg-orange-100 text-orange-700",
  DELIVERED: "bg-green-100 text-green-700",
  CANCELLED: "bg-red-100 text-red-700",
};

const UOM_LABELS: Record<string, string> = {
  PCS: "pc",
  KG: "kg",
  G: "g",
  L: "L",
  ML: "ml",
  PACK: "pack",
  BOX: "box",
  DOZEN: "dozen",
};

export function getUomLabel(uom?: string | null): string {
  if (!uom) return "unit";
  return UOM_LABELS[uom] ?? uom.toLowerCase();
}

export function formatProductUnit(product: {
  isLoose?: boolean;
  uom?: string | null;
  price: number;
  unit: string;
}): string {
  if (product.isLoose && product.uom) {
    return `${formatMoney(product.price)}/${getUomLabel(product.uom)}`;
  }
  return product.unit;
}

export function formatLooseQty(qtyMilli: number, uom?: string | null): string {
  const rounded = Math.round(qtyMilli);
  if (uom === "KG" || !uom) {
    if (rounded < 1000) return `${rounded}g`;
    const kg = rounded / 1000;
    return `${Number.isInteger(kg) ? kg : Number(kg.toFixed(2))}kg`;
  }
  if (uom === "L") {
    if (rounded < 1000) return `${rounded}ml`;
    const l = rounded / 1000;
    return `${Number.isInteger(l) ? l : Number(l.toFixed(2))}L`;
  }
  const units = rounded / 1000;
  return `${Number.isInteger(units) ? units : Number(units.toFixed(2))} ${getUomLabel(uom)}`;
}

export function getLooseWeightChips(product: {
  isLoose?: boolean;
  uom?: string | null;
  qtyStepMilli?: number;
}): { qtyMilli: number; label: string }[] {
  if (!product.isLoose) return [];
  const step = product.qtyStepMilli && product.qtyStepMilli > 0 ? product.qtyStepMilli : 250;
  const presets =
    step <= 250
      ? [250, 500, 1000]
      : step === 500
      ? [500, 1000, 2000]
      : [step, step * 2, step * 4];
  const unique = Array.from(new Set(presets.filter((m) => m >= step && m % step === 0)));
  return unique.map((qtyMilli) => ({
    qtyMilli,
    label: formatLooseQty(qtyMilli, product.uom),
  }));
}
