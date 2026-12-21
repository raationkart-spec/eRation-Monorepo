export const POS_LIMITS = {
  MIN_IDEMPOTENCY_KEY_LENGTH: 8,
  MAX_IDEMPOTENCY_KEY_LENGTH: 128,
  MAX_CART_LINES: 100,
  MAX_ITEM_QUANTITY: 10_000,
  MAX_TOTAL_QUANTITY: 50_000,
  MAX_CUSTOMER_NAME_LENGTH: 100,
  MAX_CUSTOMER_PHONE_LENGTH: 20,
  MAX_NOTES_LENGTH: 200,
  MAX_REFERENCE_LENGTH: 80,
} as const;

/**
 * Safe printable characters regex for idempotency keys.
 * Permits alphanumeric characters and standard non-control punctuation:
 * `-`, `_`, `.`, `:`, `+`, `=`, `~`, `@`, `#`, `/`.
 * Forbids whitespace, control codes, SQL syntax characters, or script tags.
 */
export const SAFE_IDEMPOTENCY_KEY_REGEX = /^[A-Za-z0-9_\-.:+=~@#/]{8,128}$/;

export interface IdempotencyKeyValidationResult {
  valid: boolean;
  cleanKey?: string;
  error?: string;
}

/**
 * Validates idempotency key length and format.
 * Guarantees keys are between 8 and 128 safe printable characters.
 */
export function validateIdempotencyKey(key: unknown): IdempotencyKeyValidationResult {
  if (!key || typeof key !== "string") {
    return {
      valid: false,
      error: "Idempotency-Key is required for POS checkout",
    };
  }

  const cleanKey = key.trim();

  if (
    cleanKey.length < POS_LIMITS.MIN_IDEMPOTENCY_KEY_LENGTH ||
    cleanKey.length > POS_LIMITS.MAX_IDEMPOTENCY_KEY_LENGTH
  ) {
    return {
      valid: false,
      error: `Idempotency-Key must be between ${POS_LIMITS.MIN_IDEMPOTENCY_KEY_LENGTH} and ${POS_LIMITS.MAX_IDEMPOTENCY_KEY_LENGTH} characters`,
    };
  }

  if (!SAFE_IDEMPOTENCY_KEY_REGEX.test(cleanKey)) {
    return {
      valid: false,
      error:
        "Idempotency-Key format invalid. Must contain only safe printable characters (alphanumeric, -, _, ., :, +, =, ~, @, #, /)",
    };
  }

  return { valid: true, cleanKey };
}

/**
 * Normalizes and bounds customer name consistently before hashing and DB persistence.
 */
export function sanitizeCustomerName(name: unknown): string {
  if (!name || typeof name !== "string") {
    return "Walk-in Customer";
  }
  const trimmed = name.trim();
  if (!trimmed) {
    return "Walk-in Customer";
  }
  return trimmed.slice(0, POS_LIMITS.MAX_CUSTOMER_NAME_LENGTH);
}

/**
 * Normalizes and bounds customer phone consistently before hashing and DB persistence.
 */
export function sanitizeCustomerPhone(phone: unknown): string {
  if (!phone || typeof phone !== "string") {
    return "";
  }
  return phone.trim().slice(0, POS_LIMITS.MAX_CUSTOMER_PHONE_LENGTH);
}

/**
 * Normalizes and bounds payment reference consistently before hashing and DB persistence.
 */
export function sanitizeReference(ref: unknown): string | null {
  if (!ref || typeof ref !== "string") {
    return null;
  }
  const trimmed = ref.trim();
  if (!trimmed) {
    return null;
  }
  return trimmed.slice(0, POS_LIMITS.MAX_REFERENCE_LENGTH);
}

/**
 * Normalizes and bounds order / payment notes consistently before hashing and DB persistence.
 */
export function sanitizeNotes(notes: unknown): string | null {
  if (!notes || typeof notes !== "string") {
    return null;
  }
  const trimmed = notes.trim();
  if (!trimmed) {
    return null;
  }
  return trimmed.slice(0, POS_LIMITS.MAX_NOTES_LENGTH);
}

export function parseCashTendered(input: string): number | undefined {
  const value = input.trim();
  if (!/^(?:\d+(?:\.\d{0,2})?|\.\d{1,2})$/.test(value)) return undefined;

  const paise = Math.round(Number(value) * 100);
  return Number.isSafeInteger(paise) && paise <= 2_147_483_647 ? paise : undefined;
}
