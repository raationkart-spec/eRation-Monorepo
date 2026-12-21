import {
  BillingError,
  assertNonNegativeInteger,
  assertPositiveInteger,
  assertSafeInteger,
} from "./errors";

export { BillingError, type BillingErrorCode } from "./errors";

export type DiscountInput =
  | { type: "PCT"; bps: number }
  | { type: "FLAT"; amount: number };

export type RoundOffMode = "NEAREST_RUPEE" | "NONE" | "DOWN_RUPEE";

export interface ComputeLineInput {
  unitPrice: number;
  qtyMilli: number;
  pricePerQtyMilli?: number;
  lineDiscount?: DiscountInput;
}

export interface ComputeLineResult {
  gross: number;
  lineDiscount: number;
  net: number;
}

export interface BillLineInput extends ComputeLineInput {
  mrp: number;
}

export interface ComputedBillLine {
  mrpGross: number;
  gross: number;
  lineDiscount: number;
  billDiscount: number;
  net: number;
  qtyMilli: number;
}

export interface ComputeBillInput {
  lines: BillLineInput[];
  billDiscount?: DiscountInput;
  roundOffMode: RoundOffMode;
}

export interface ComputeBillResult {
  lines: ComputedBillLine[];
  subtotal: number;
  lineDiscountTotal: number;
  billDiscount: number;
  roundOff: number;
  payable: number;
  mrpSavings: number;
}

export interface ReturnableLine {
  qtyMilli: number;
  net: number;
  returnedQtyMilli?: number;
}

/**
 * Half-up integer division for non-negative BigInt numerator and positive BigInt denominator.
 */
function roundHalfUpDiv(numerator: bigint, denominator: bigint): number {
  const quotient = (numerator * 2n + denominator) / (2n * denominator);
  const result = Number(quotient);
  if (!Number.isSafeInteger(result)) {
    throw new BillingError(
      "INVALID_INTEGER",
      "Computed monetary value exceeds safe integer range",
    );
  }
  return result;
}

function computeDiscountAmount(
  baseAmount: number,
  discount: DiscountInput | undefined,
  label: string,
): number {
  if (!discount) {
    return 0;
  }

  if (discount.type === "PCT") {
    assertSafeInteger(discount.bps, `${label}.bps`);
    if (discount.bps < 0) {
      throw new BillingError(
        "INVALID_DISCOUNT",
        `${label}.bps must be non-negative (received ${discount.bps})`,
      );
    }
    if (discount.bps > 10000) {
      throw new BillingError(
        "DISCOUNT_EXCEEDS_AMOUNT",
        `${label}.bps cannot exceed 10000 (100%)`,
      );
    }
    return roundHalfUpDiv(BigInt(baseAmount) * BigInt(discount.bps), 10000n);
  }

  if (discount.type === "FLAT") {
    assertNonNegativeInteger(discount.amount, `${label}.amount`);
    if (discount.amount > baseAmount) {
      throw new BillingError(
        "DISCOUNT_EXCEEDS_AMOUNT",
        `${label}.amount (${discount.amount}) exceeds base amount (${baseAmount})`,
      );
    }
    return discount.amount;
  }

  throw new BillingError(
    "INVALID_DISCOUNT",
    `Unsupported ${label} discount type`,
  );
}

/**
 * Computes gross, discount, and net (in integer paise) for a single bill line.
 * Rounds half-up to the nearest paisa.
 */
export function computeLine(input: ComputeLineInput): ComputeLineResult {
  assertNonNegativeInteger(input.unitPrice, "unitPrice");
  assertPositiveInteger(input.qtyMilli, "qtyMilli", "INVALID_QTY");

  const pricePerQtyMilli = input.pricePerQtyMilli ?? 1000;
  assertPositiveInteger(pricePerQtyMilli, "pricePerQtyMilli", "INVALID_QTY");
  const gross = roundHalfUpDiv(
    BigInt(input.unitPrice) * BigInt(input.qtyMilli),
    BigInt(pricePerQtyMilli),
  );
  const lineDiscount = computeDiscountAmount(
    gross,
    input.lineDiscount,
    "lineDiscount",
  );
  const net = gross - lineDiscount;

  if (net < 0) {
    throw new BillingError(
      "NEGATIVE_AMOUNT",
      "Line net amount cannot be negative",
    );
  }

  return { gross, lineDiscount, net };
}

/**
 * Apportions `totalDiscount` across line net amounts using the largest-remainder
 * (Hamilton) method so the integer parts sum exactly to `totalDiscount`.
 */
function apportionBillDiscount(
  lineNets: number[],
  totalNet: number,
  totalDiscount: number,
): number[] {
  if (totalDiscount === 0 || totalNet === 0 || lineNets.length === 0) {
    return lineNets.map(() => 0);
  }

  const totalNetBig = BigInt(totalNet);
  const totalDiscountBig = BigInt(totalDiscount);

  const shares = lineNets.map((net, index) => {
    const numerator = totalDiscountBig * BigInt(net);
    const floorShare = Number(numerator / totalNetBig);
    const remainder = numerator % totalNetBig;
    return { index, floorShare, remainder };
  });

  const allocated = shares.reduce((sum, s) => sum + s.floorShare, 0);
  const remaining = totalDiscount - allocated;

  const sortedByRemainder = [...shares].sort((a, b) => {
    if (b.remainder > a.remainder) return 1;
    if (b.remainder < a.remainder) return -1;
    return a.index - b.index;
  });

  const result = shares.map((s) => s.floorShare);
  for (let i = 0; i < remaining; i++) {
    result[sortedByRemainder[i].index] += 1;
  }

  return result;
}

function computeRoundOff(netTotal: number, mode: RoundOffMode): number {
  const rem = netTotal % 100;
  switch (mode) {
    case "NONE":
      return 0;
    case "DOWN_RUPEE":
      return -rem;
    case "NEAREST_RUPEE":
      if (rem === 0) return 0;
      return rem < 50 ? -rem : 100 - rem;
    default:
      throw new BillingError(
        "INVALID_ROUND_OFF_MODE",
        `Unsupported roundOffMode: ${String(mode)}`,
      );
  }
}

/**
 * Computes full bill totals, apportioned per-line bill discounts, round-off,
 * payable amount, and MRP savings. All monetary values are in integer paise.
 */
export function computeBill(input: ComputeBillInput): ComputeBillResult {
  const lineResults = input.lines.map((line, idx) => {
    assertNonNegativeInteger(line.mrp, `lines[${idx}].mrp`);
    const computed = computeLine(line);
    const mrpGross = roundHalfUpDiv(
      BigInt(line.mrp) * BigInt(line.qtyMilli),
      1000n,
    );
    return {
      mrpGross,
      qtyMilli: line.qtyMilli,
      ...computed,
    };
  });

  const subtotal = lineResults.reduce((sum, l) => sum + l.gross, 0);
  const lineDiscountTotal = lineResults.reduce(
    (sum, l) => sum + l.lineDiscount,
    0,
  );
  const netAfterLineDiscounts = subtotal - lineDiscountTotal;

  const billDiscount = computeDiscountAmount(
    netAfterLineDiscounts,
    input.billDiscount,
    "billDiscount",
  );

  const apportioned = apportionBillDiscount(
    lineResults.map((l) => l.net),
    netAfterLineDiscounts,
    billDiscount,
  );

  const lines: ComputedBillLine[] = lineResults.map((l, idx) => {
    const lineBillDiscount = apportioned[idx];
    return {
      mrpGross: l.mrpGross,
      gross: l.gross,
      lineDiscount: l.lineDiscount,
      billDiscount: lineBillDiscount,
      net: l.net - lineBillDiscount,
      qtyMilli: l.qtyMilli,
    };
  });

  const netTotal = netAfterLineDiscounts - billDiscount;
  const roundOff = computeRoundOff(netTotal, input.roundOffMode);
  const payable = netTotal + roundOff;

  const totalMrp = lines.reduce((sum, l) => sum + l.mrpGross, 0);
  const mrpSavings = Math.max(0, totalMrp - payable);

  return {
    lines,
    subtotal,
    lineDiscountTotal,
    billDiscount,
    roundOff,
    payable,
    mrpSavings,
  };
}

/**
 * Computes the exact refund (in paise) for returning `returnedQtyMilli` of a
 * billed line, using its apportioned `net` amount.
 *
 * Uses cumulative difference rounding when `alreadyReturnedQtyMilli` (or
 * `line.returnedQtyMilli`) is provided so partial returns across multiple calls
 * sum to at most `line.net` and never over-refund.
 */
export function refundForReturnedQty(
  line: ReturnableLine,
  returnedQtyMilli: number,
  alreadyReturnedQtyMilli = line.returnedQtyMilli ?? 0,
): number {
  assertPositiveInteger(line.qtyMilli, "line.qtyMilli", "INVALID_QTY");
  assertNonNegativeInteger(line.net, "line.net");
  assertPositiveInteger(
    returnedQtyMilli,
    "returnedQtyMilli",
    "INVALID_RETURN_QTY",
  );
  assertNonNegativeInteger(alreadyReturnedQtyMilli, "alreadyReturnedQtyMilli");

  const newTotalReturned = alreadyReturnedQtyMilli + returnedQtyMilli;
  if (newTotalReturned > line.qtyMilli) {
    throw new BillingError(
      "INVALID_RETURN_QTY",
      `Returned quantity (${newTotalReturned}) exceeds billed quantity (${line.qtyMilli})`,
    );
  }

  const lineQtyBig = BigInt(line.qtyMilli);
  const lineNetBig = BigInt(line.net);

  const cumulativeAfter = roundHalfUpDiv(
    lineNetBig * BigInt(newTotalReturned),
    lineQtyBig,
  );
  const cumulativeBefore =
    alreadyReturnedQtyMilli === 0
      ? 0
      : roundHalfUpDiv(
          lineNetBig * BigInt(alreadyReturnedQtyMilli),
          lineQtyBig,
        );

  return cumulativeAfter - cumulativeBefore;
}

/** Allocates an integer amount by cumulative rounding and preserves its sum. */
export function allocateAmountByWeight(amount: number, weights: number[]): number[] {
  const totalWeight = weights.reduce((sum, weight) => sum + weight, 0);
  if (!totalWeight) return weights.map((_, index) => index === 0 ? amount : 0);

  let previous = 0;
  return weights.map(weight => {
    if (!weight) return 0;
    const share = refundForReturnedQty({ qtyMilli: totalWeight, net: amount }, weight, previous);
    previous += weight;
    return share;
  });
}
