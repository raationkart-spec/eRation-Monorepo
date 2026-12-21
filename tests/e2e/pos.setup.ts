import { randomUUID, scryptSync } from "node:crypto";
import { PrismaClient } from "@prisma/client";
import { hashPassword } from "../../lib/auth/password";

const password = "local-pos-e2e-password";
export const cashierPin = "4321";

export default async function setup() {
  const url = process.env.E2E_DATABASE_URL;
  if (!url) return;
  const marker = "pos-e2e-" + randomUUID().slice(0, 8);
  const barcodeBase = 100_000_000 + Number.parseInt(marker.slice(-7), 16) * 20;
  const db = new PrismaClient({ datasourceUrl: url });
  const instruments = [
    ["Basmati Rice", "🍚", "1 kg", 8500, 9900], ["Chana Dal", "🥣", "500 g", 5200, 6000],
    ["Pure Ghee", "🫙", "200 ml", 7400, 8800], ["Tata Salt", "🧂", "1 kg", 2800, 3000],
    ["Masala Chai", "☕", "250 g", 10800, 12000], ["Loose Toor Dal", "🌾", "kg", 12000, 14500],
    ["Farm Fresh Milk", "🥛", "500 ml", 3300, 3500], ["Red Onions", "🧅", "1 kg", 3800, 4500],
    ["Poha Thick", "🥣", "500 g", 4900, 5500], ["Whole Wheat Atta", "🌾", "5 kg", 24400, 26000],
    ["Mustard Oil", "🫗", "1 L", 15400, 17500], ["Glucose Biscuits", "🍪", "100 g", 1600, 2000],
    ["Turmeric Powder", "🟡", "100 g", 4200, 5000], ["Cumin Seeds", "🌿", "100 g", 6800, 7900],
    ["Apple Royal Gala", "🍎", "1 pc", 2800, 3200], ["Sweet Lime", "🍋", "1 pc", 1700, 2000],
  ] as const;
  try {
    const register = await db.$transaction(async tx => {
      await tx.storeConfig.upsert({ where: { id: "default" }, update: {}, create: { id: "default" } });
      const cashier = await tx.user.create({ data: {
        name: "Meera Sharma", email: marker + "@example.test", role: "CASHIER", passwordHash: hashPassword(password),
      } });
      const relief = await tx.user.create({ data: {
        name: "Anil Kumar", email: marker + "-relief@example.test", role: "CASHIER",
        posPinHash: `scrypt:${marker}:${scryptSync(cashierPin, marker, 64).toString("hex")}`,
      } });
      const existing = await tx.storeConfig.findMany({
        select: { posInvoicePrefix: true, onlineInvoicePrefix: true, returnInvoicePrefix: true },
      });
      const prefixes = new Set(existing.flatMap(config => [config.posInvoicePrefix, config.onlineInvoicePrefix, config.returnInvoicePrefix]));
      let candidate = barcodeBase % 46656;
      const nextPrefix = () => {
        for (let attempts = 0; attempts < 46656; attempts++) {
          const prefix = (candidate++ % 46656).toString(36).toUpperCase().padStart(3, "0");
          if (!prefixes.has(prefix)) {
            prefixes.add(prefix);
            return prefix;
          }
        }
        throw new Error("No unused POS fixture invoice prefix");
      };
      await tx.storeConfig.create({ data: {
        id: marker, legalName: "Semart Market", upiVpa: "semart-test@upi",
        posInvoicePrefix: nextPrefix(), returnInvoicePrefix: nextPrefix(),
      } });
      const categories = await Promise.all(["Grains & staples", "Dairy", "Pantry", "Fresh produce"].map((name, index) => tx.category.create({
        data: { name, emoji: "📦", slug: marker + "-" + ["grains", "dairy", "pantry", "produce"][index] },
      })));
      for (const [i, [name, emoji, unit, price, mrp]] of instruments.entries()) {
        const loose = i === 5;
        const category = categories[i === 2 || i === 6 ? 1 : i === 7 || i >= 14 ? 3 : [0, 1, 5, 8, 9].includes(i) ? 0 : 2];
        await tx.product.create({ data: {
          storeId: marker, slug: marker + "-product-" + i, categorySlug: category.slug,
          name, emoji, unit, price, mrp, sortOrder: i, tags: [], stockMilli: 120_000,
          openingStockMilli: 120_000, isLoose: loose, uom: loose ? "KG" : "PCS", qtyStepMilli: loose ? 5 : 1000,
          barcodes: { create: { code: String(barcodeBase + i + 1), unitMultiplierMilli: 1000 } },
        } });
      }
      const terminal = await tx.terminal.create({ data: { storeId: marker, name: "Market Counter 02", deviceFingerprint: marker + "-terminal" } });
      const training = await tx.terminal.create({ data: { storeId: marker, name: "Training Counter", deviceFingerprint: marker + "-training" } });
      const shift = await tx.shift.create({ data: {
        storeId: marker, terminalId: terminal.id, cashierId: cashier.id, openingFloat: 20_000, expectedCash: 20_000,
      } });
      await tx.cashbookEntry.create({ data: {
        storeId: marker, terminalId: terminal.id, shiftId: shift.id, actorId: cashier.id,
        account: "CASH_DRAWER", direction: "IN", type: "OPENING", amount: 20_000,
      } });
      return { cashier, relief, terminal, training };
    });
    process.env.POS_E2E_BARCODE_BASE = String(barcodeBase);
    process.env.POS_E2E_EMAIL = register.cashier.email!;
    process.env.POS_E2E_PASSWORD = password;
    process.env.POS_E2E_RELIEF = register.relief.id;
    process.env.POS_E2E_TERMINAL = register.terminal.id;
    process.env.POS_E2E_TRAINING = register.training.id;
  } finally {
    await db.$disconnect();
  }
}
