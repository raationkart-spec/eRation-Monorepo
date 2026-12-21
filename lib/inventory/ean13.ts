export function ean13CheckDigit(first12: string): number {
  if (!/^\d{12}$/.test(first12)) throw new RangeError("EAN-13 body must be 12 digits");
  let sum = 0;
  for (let i = 0; i < 12; i++) sum += Number(first12[i]) * (i % 2 === 0 ? 1 : 3);
  return (10 - (sum % 10)) % 10;
}

export function isValidEan13(code: string): boolean {
  return /^\d{13}$/.test(code) && ean13CheckDigit(code.slice(0, 12)) === Number(code[12]);
}

/** Internal (in-store) EAN-13: prefix 200-299 + 9 serial digits + check digit. */
export function internalEan13(serial: number, prefix = 200): string {
  if (!Number.isInteger(prefix) || prefix < 200 || prefix > 299) throw new RangeError("Internal prefix must be 200-299");
  if (!Number.isInteger(serial) || serial < 0 || serial > 999_999_999) throw new RangeError("Serial must be 0-999999999");
  const body = `${prefix}${String(serial).padStart(9, "0")}`;
  return body + ean13CheckDigit(body);
}
