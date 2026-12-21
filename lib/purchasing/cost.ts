/** Integer money/quantity math for purchases. Money is paise, quantity is milli-units. */

/** Half-up integer division for non-negative numerators. */
export function divRound(numerator: bigint, denominator: bigint): bigint {
  if (denominator <= 0n) throw new RangeError("Denominator must be positive");
  if (numerator < 0n) return -divRound(-numerator, denominator);
  return (numerator * 2n + denominator) / (denominator * 2n);
}

export interface LineInput {
  qtyMilli: number;
  rate: number; // paise per whole unit (1000 milli)
  discountBp: number; // basis points: 1250 = 12.5%
}

export function lineAmounts({ qtyMilli, rate, discountBp }: LineInput) {
  const gross = divRound(BigInt(rate) * BigInt(qtyMilli), 1000n);
  const discount = divRound(gross * BigInt(discountBp), 10_000n);
  const lineTotal = gross - discount;
  if (lineTotal > 2_147_483_647n) throw new RangeError("Line total exceeds the supported range");
  return { gross: Number(gross), discount: Number(discount), lineTotal: Number(lineTotal) };
}

/** Net paid rate per whole unit: lineTotal spread over the paid (non-free) quantity. */
export function netUnitRate(lineTotal: number, qtyMilli: number): number | null {
  if (qtyMilli <= 0) return null;
  return Number(divRound(BigInt(lineTotal) * 1000n, BigInt(qtyMilli)));
}

export interface AvgCostInput {
  oldQtyMilli: number;
  oldAvg: number | null; // paise per whole unit
  qtyMilli: number; // paid quantity received
  freeQtyMilli: number; // free quantity received at zero cost
  lineTotal: number; // paise paid for the paid quantity (after line discount)
}

/**
 * Weighted average cost: (oldQty*oldAvg + paidValue) / (oldQty + qty + free).
 * Free quantity dilutes the average (zero cost). If the old stock is zero or negative,
 * the old term is dropped, so with no free qty the new average is exactly the net rate.
 */
export function weightedAvgCost(input: AvgCostInput): number | null {
  const inQty = input.qtyMilli + input.freeQtyMilli;
  if (inQty <= 0) return input.oldAvg;
  const oldQty = input.oldQtyMilli > 0 && input.oldAvg !== null ? BigInt(input.oldQtyMilli) : 0n;
  const oldValue = oldQty * BigInt(input.oldAvg ?? 0); // milli-unit * paise
  const newValue = BigInt(input.lineTotal) * 1000n; // paise * 1000 == milli-unit * paise per unit
  return Number(divRound(oldValue + newValue, oldQty + BigInt(inQty)));
}
