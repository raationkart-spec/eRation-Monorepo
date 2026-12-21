export type BillingErrorCode =
  | "INVALID_INTEGER"
  | "NEGATIVE_AMOUNT"
  | "INVALID_QTY"
  | "INVALID_DISCOUNT"
  | "DISCOUNT_EXCEEDS_AMOUNT"
  | "INSUFFICIENT_TENDERED"
  | "INVALID_DENOMINATION"
  | "WRITE_OFF_EXCEEDS_CAP"
  | "INVALID_RETURN_QTY"
  | "INVALID_ROUND_OFF_MODE";

/**
 * Typed error thrown by the pure billing and cash-handling engine.
 */
export class BillingError extends Error {
  readonly code: BillingErrorCode;

  constructor(code: BillingErrorCode, message: string) {
    super(message);
    this.name = "BillingError";
    this.code = code;
  }
}

export function assertSafeInteger(value: number, field: string): void {
  if (typeof value !== "number" || !Number.isSafeInteger(value)) {
    throw new BillingError(
      "INVALID_INTEGER",
      `${field} must be a safe integer (received ${String(value)})`,
    );
  }
}

export function assertNonNegativeInteger(value: number, field: string): void {
  assertSafeInteger(value, field);
  if (value < 0) {
    throw new BillingError(
      "NEGATIVE_AMOUNT",
      `${field} must be non-negative (received ${value})`,
    );
  }
}

export function assertPositiveInteger(
  value: number,
  field: string,
  code: BillingErrorCode = "INVALID_QTY",
): void {
  assertSafeInteger(value, field);
  if (value <= 0) {
    throw new BillingError(
      code,
      `${field} must be greater than 0 (received ${value})`,
    );
  }
}
