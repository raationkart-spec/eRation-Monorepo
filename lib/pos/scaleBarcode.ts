export const defaultScalePrefixes = { "21": "weight", "22": "price" } as const;
export type ScalePrefixes = Readonly<Record<string, "weight" | "price">>;

export function parseScaleBarcode(code: string, prefixes: ScalePrefixes = defaultScalePrefixes) {
  if (!/^\d{13}$/.test(code)) return null;
  const prefix = code.slice(0, 2);
  const kind = prefixes[prefix];
  if (!kind) return null;
  const checksum = [...code].reduce((sum, digit, i) => sum + Number(digit) * (i % 2 ? 3 : 1), 0);
  const value = Number(code.slice(7, 12));
  if (checksum % 10 || !value) return null;
  const plu = code.slice(2, 7);
  return kind === "weight" ? { kind, plu, qtyMilli: value } : { kind, plu, amount: value };
}
