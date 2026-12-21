export const MILLI_PER_UNIT = 1000;

export function wholeUnits(stockMilli: number): number {
  return Math.floor(stockMilli / MILLI_PER_UNIT);
}

export function withLegacyStock<T extends { stockMilli: number }>(product: T) {
  return { ...product, stockQty: wholeUnits(product.stockMilli) };
}

export function withLegacyStockThreshold<T extends { stockMilli: number; lowStockMilli: number }>(product: T) {
  return { ...withLegacyStock(product), lowStockThreshold: wholeUnits(product.lowStockMilli) };
}

export function sellableStock(product: { stockMilli: number; qtyStepMilli: number; isLoose: boolean }): boolean {
  return product.stockMilli >= (product.isLoose ? product.qtyStepMilli : MILLI_PER_UNIT);
}

export function toStockMilli(milli: unknown, units: unknown): number {
  const value = milli === undefined ? Number(units) * MILLI_PER_UNIT : Number(milli);
  if ((milli === undefined && !Number.isInteger(Number(units))) ||
      !Number.isInteger(value) || value < -2_147_483_648 || value > 2_147_483_647) {
    throw new RangeError("Stock quantity exceeds the signed integer range or is not an integer");
  }
  return value;
}

// Costs and internal inventory controls are private even on nested public product responses.
export const publicProductOmit = {
  avgCost: true,
  costPrice: true,
  openingStockMilli: true,
  reorderLevelMilli: true,
  reorderQtyMilli: true,
  wholesalePrice: true,
  wholesaleMinQtyMilli: true,
  alternateUnits: true,
  trackBatch: true,
  storeId: true,
} as const;


export function availableStockMilli(product: { stockMilli?: number; stockQty: number }): number {
  return product.stockMilli ?? product.stockQty * MILLI_PER_UNIT;
}

export function hasWholeUnitStock(product: { stockMilli?: number; stockQty: number }, quantity = 1): boolean {
  return availableStockMilli(product) >= quantity * MILLI_PER_UNIT;
}


export function withReceiptQuantities<T extends { items: { qtyMilli?: number; quantity: number }[] }>(order: T) {
  return {
    ...order,
    items: order.items.map((item) => ({
      ...item,
      quantity: item.qtyMilli === undefined ? item.quantity : item.qtyMilli / MILLI_PER_UNIT,
    })),
  };
}
