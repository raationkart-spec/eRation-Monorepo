import { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { MILLI_PER_UNIT } from "@/lib/inventory/quantity";

export interface ReorderInput {
  stockMilli: number;
  reorderLevelMilli: number | null;
  reorderQtyMilli: number | null;
  /** Average daily sales over the lookback window, in milli-units. */
  avgDailyMilli: number;
  stepMilli: number;
  coverDays: number;
  leadDays: number;
}

export interface ReorderDecision {
  reorder: boolean;
  reason: "BELOW_LEVEL" | "LOW_COVER" | null;
  suggestedQtyMilli: number;
  daysOfCover: number | null;
}

export const ceilToStep = (value: number, step: number) => {
  const s = Math.max(1, step);
  return Math.ceil(value / s) * s;
};

/** Pure reorder maths: level breach or < N days of cover triggers; qty = reorderQty else avg × (N+lead) − stock. */
export function evaluateReorder(i: ReorderInput): ReorderDecision {
  const daysOfCover = i.avgDailyMilli > 0 ? i.stockMilli / i.avgDailyMilli : null;
  const belowLevel = i.reorderLevelMilli != null && i.stockMilli <= i.reorderLevelMilli;
  const lowCover = daysOfCover != null && daysOfCover < i.coverDays;
  if (!belowLevel && !lowCover) return { reorder: false, reason: null, suggestedQtyMilli: 0, daysOfCover };

  let qty: number;
  if (i.reorderQtyMilli != null && i.reorderQtyMilli > 0) qty = i.reorderQtyMilli;
  else qty = Math.ceil(i.avgDailyMilli * (i.coverDays + i.leadDays) - i.stockMilli);
  qty = ceilToStep(Math.max(qty, 0), i.stepMilli);
  if (qty <= 0) qty = Math.max(1, i.stepMilli); // flagged but no demand data: order one step
  return { reorder: true, reason: belowLevel ? "BELOW_LEVEL" : "LOW_COVER", suggestedQtyMilli: qty, daysOfCover };
}

export interface ReorderLine {
  productId: string;
  name: string;
  unit: string;
  rackLocation: string | null;
  stockMilli: number;
  reorderLevelMilli: number | null;
  avgDailyMilli: number;
  daysOfCover: number | null;
  reason: "BELOW_LEVEL" | "LOW_COVER";
  suggestedQtyMilli: number;
  rate: number;
}

export interface ReorderGroup {
  supplierId: string | null;
  supplierName: string | null;
  supplierPhone: string | null;
  lines: ReorderLine[];
}

export async function getReorderSuggestions(
  opts: { coverDays?: number; leadDays?: number; lookbackDays?: number; now?: Date } = {},
): Promise<{ coverDays: number; leadDays: number; groups: ReorderGroup[] }> {
  const coverDays = Math.min(Math.max(opts.coverDays ?? 7, 1), 90);
  const leadDays = Math.min(Math.max(opts.leadDays ?? 2, 0), 60);
  const lookbackDays = opts.lookbackDays ?? 30;
  const since = new Date((opts.now ?? new Date()).getTime() - lookbackDays * 86_400_000);

  const sales = await db.$queryRaw<{ productId: string; qty: bigint }[]>(Prisma.sql`
    SELECT oi."productId", SUM(oi."qtyMilli")::bigint AS qty
    FROM "OrderItem" oi JOIN "Order" o ON o."id" = oi."orderId"
    WHERE oi."productId" IS NOT NULL AND o."type" = 'SALE' AND o."status" <> 'CANCELLED'
      AND o."createdAt" >= ${since}
    GROUP BY oi."productId"`);
  const avgDaily = new Map(sales.map((s) => [s.productId, Number(s.qty) / lookbackDays]));

  const products = await db.product.findMany({
    where: { isActive: true },
    select: {
      id: true, name: true, unit: true, rackLocation: true, stockMilli: true, reorderLevelMilli: true,
      reorderQtyMilli: true, isLoose: true, qtyStepMilli: true, costPrice: true, avgCost: true,
      preferredSupplier: { select: { id: true, name: true, phone: true } },
    },
    orderBy: { name: "asc" },
  });

  const groups = new Map<string, ReorderGroup>();
  for (const p of products) {
    const avg = avgDaily.get(p.id) ?? 0;
    const decision = evaluateReorder({
      stockMilli: p.stockMilli, reorderLevelMilli: p.reorderLevelMilli, reorderQtyMilli: p.reorderQtyMilli,
      avgDailyMilli: avg, stepMilli: p.isLoose ? p.qtyStepMilli : MILLI_PER_UNIT, coverDays, leadDays,
    });
    if (!decision.reorder || !decision.reason) continue;
    const key = p.preferredSupplier?.id ?? "none";
    let group = groups.get(key);
    if (!group) {
      group = {
        supplierId: p.preferredSupplier?.id ?? null, supplierName: p.preferredSupplier?.name ?? null,
        supplierPhone: p.preferredSupplier?.phone ?? null, lines: [],
      };
      groups.set(key, group);
    }
    group.lines.push({
      productId: p.id, name: p.name, unit: p.unit, rackLocation: p.rackLocation, stockMilli: p.stockMilli,
      reorderLevelMilli: p.reorderLevelMilli, avgDailyMilli: Math.round(avg), daysOfCover: decision.daysOfCover,
      reason: decision.reason, suggestedQtyMilli: decision.suggestedQtyMilli, rate: p.costPrice ?? p.avgCost ?? 0,
    });
  }
  const list = [...groups.values()].sort((a, b) =>
    a.supplierId === null ? 1 : b.supplierId === null ? -1 : (a.supplierName ?? "").localeCompare(b.supplierName ?? ""));
  return { coverDays, leadDays, groups: list };
}
