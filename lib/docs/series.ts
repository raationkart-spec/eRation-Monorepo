import type { Prisma } from "@prisma/client";

const series = {
  POS: { field: "posInvoicePrefix", fallback: "SM" },
  ONLINE: { field: "onlineInvoicePrefix", fallback: "SO" },
  RETURN: { field: "returnInvoicePrefix", fallback: "SR" },
  PURCHASE: { field: "purchaseInvoicePrefix", fallback: "PU" },
  PO: { field: null, fallback: "PO" },
} as const;

export type DocumentSeriesKey = keyof typeof series;

type SeriesOptions = { storeId?: string; at?: Date };

const istMonth = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Asia/Kolkata",
  year: "numeric",
  month: "numeric",
});

export function financialYear(at: Date): string {
  const parts = istMonth.formatToParts(at);
  const month = Number(parts.find(({ type }) => type === "month")?.value);
  const year = Number(parts.find(({ type }) => type === "year")?.value) - (month < 4 ? 1 : 0);
  const format = (value: number) => String(value % 100).padStart(2, "0");
  return `${format(year)}-${format(year + 1)}`;
}

export async function reserveBlock(
  tx: Prisma.TransactionClient,
  key: DocumentSeriesKey,
  size: number,
  { storeId = "main", at = new Date() }: SeriesOptions = {},
) {
  if (!Number.isInteger(size) || size < 1 || size > 999_999) {
    throw new RangeError("Invoice block size must be between 1 and 999999");
  }
  const { field, fallback } = series[key];
  const config = field
    ? await tx.storeConfig.findUnique({
        where: { id: storeId === "main" ? "default" : storeId },
        select: { [field]: true },
      })
    : null;
  const prefix = (field && config?.[field]) || fallback;
  if (!/^[A-Z0-9]{1,3}$/.test(prefix)) {
    throw new Error("Invoice prefix must have 1–3 uppercase letters or digits");
  }
  const fy = financialYear(at);
  const scopedKey = storeId === "main" ? key : `${key}:${storeId}`;
  const [row] = await tx.$queryRaw<{ prefix: string; start: number; end: number }[]>`
    INSERT INTO "DocumentSeries" ("key", "fy", "prefix", "next", "storeId")
    VALUES (${scopedKey}, ${fy}, ${prefix}, ${size + 1}, ${storeId})
    ON CONFLICT ("key", "fy") DO UPDATE
    SET "next" = "DocumentSeries"."next" + ${size}::integer
    WHERE "DocumentSeries"."next" + ${size}::integer <= 1000000
    RETURNING "prefix", "next" - ${size}::integer AS "start", "next" - 1 AS "end"
  `;
  if (!row) throw new Error("Invoice series has reached its financial-year limit");
  return { ...row, fy };
}

export async function nextNumber(
  tx: Prisma.TransactionClient,
  key: DocumentSeriesKey,
  options?: SeriesOptions,
): Promise<string> {
  const { prefix, fy, start } = await reserveBlock(tx, key, 1, options);
  return `${prefix}/${fy}/${String(start).padStart(6, "0")}`;
}
