/**
 * Load-test seed. Creates ~10k products (with barcodes and stock), 2 terminals,
 * 2 cashiers (+ manager/admin), open shifts and a serviceable pincode in the
 * TARGET database, then writes tests/load/seed.json (gitignored) with the ids and
 * ready-made session cookies the load scripts need.
 *
 *   DATABASE_URL=... DIRECT_URL=... AUTH_SECRET=... npx tsx scripts/load-seed.ts [--products=10000]
 *
 * REFUSES to run against a non-local database unless LOAD_SEED_ALLOW_REMOTE=1.
 */
import { writeFileSync, mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { encode } from "@auth/core/jwt";
import { db } from "../lib/db";
import { openShift } from "../lib/pos/shifts";

const arg = (name: string, fallback: number) => {
  const hit = process.argv.find(a => a.startsWith(`--${name}=`));
  return hit ? Number(hit.split("=")[1]) : fallback;
};
const PRODUCTS = arg("products", 10_000);
const OUT = resolve(process.cwd(), "tests/load/seed.json");

function assertLocal() {
  const url = process.env.DATABASE_URL ?? "";
  const local = /@(localhost|127\.0\.0\.1)(:\d+)?\//.test(url);
  if (!url) throw new Error("DATABASE_URL is not set");
  if (!local && process.env.LOAD_SEED_ALLOW_REMOTE !== "1") {
    throw new Error("Refusing to seed a non-local database. Set LOAD_SEED_ALLOW_REMOTE=1 only for a throwaway staging branch.");
  }
}

const CATEGORIES = ["staples", "snacks", "beverages", "dairy", "personal-care", "household", "spices", "frozen"];
const WORDS = ["Aashirvaad", "Tata", "Fortune", "Parle", "Amul", "Britannia", "Dabur", "Haldiram", "Maggi", "Surf", "Colgate", "Lux"];
const THINGS = ["Atta", "Rice", "Dal", "Oil", "Biscuit", "Namkeen", "Tea", "Milk", "Soap", "Shampoo", "Salt", "Sugar", "Masala", "Noodles"];

async function main() {
  assertLocal();
  const secret = process.env.AUTH_SECRET || process.env.NEXTAUTH_SECRET;
  if (!secret) throw new Error("Set AUTH_SECRET (same value the server uses) so session cookies can be minted");

  await db.storeConfig.upsert({ where: { id: "default" }, update: { isStoreOpen: true, minOrderValue: 0 }, create: { id: "default", minOrderValue: 0 } });
  await db.serviceablePincode.upsert({ where: { pincode: "734001" }, update: {}, create: { pincode: "734001" } }).catch(() => undefined);
  for (const [i, slug] of CATEGORIES.entries()) {
    await db.category.upsert({ where: { slug }, update: {}, create: { slug, name: slug, emoji: "🛒", sortOrder: i } });
  }

  // Idempotent re-runs: products keyed by slug "load-<n>".
  const existing = await db.product.count({ where: { slug: { startsWith: "load-" } } });
  const BATCH = 1000;
  for (let start = existing; start < PRODUCTS; start += BATCH) {
    const rows = [];
    for (let n = start; n < Math.min(start + BATCH, PRODUCTS); n++) {
      const loose = n % 25 === 0;
      const price = 2000 + ((n * 37) % 48000);
      rows.push({
        name: `${WORDS[n % WORDS.length]} ${THINGS[n % THINGS.length]} ${n}`,
        slug: `load-${n}`, categorySlug: CATEGORIES[n % CATEGORIES.length],
        unit: loose ? "kg" : "pc", uom: loose ? ("KG" as const) : ("PCS" as const), isLoose: loose, qtyStepMilli: loose ? 50 : 1000,
        mrp: price + 500, price, costPrice: Math.round(price * 0.8), avgCost: Math.round(price * 0.8),
        stockMilli: 1_000_000, openingStockMilli: 1_000_000, emoji: "🛒", tags: [THINGS[n % THINGS.length].toLowerCase()],
        itemCode: `LD${String(n).padStart(6, "0")}`, barcode: `890${String(n).padStart(10, "0")}`, sortOrder: n,
      });
    }
    const created = await db.product.createManyAndReturn({ data: rows, select: { id: true, barcode: true } });
    await db.productBarcode.createMany({ data: created.map(p => ({ productId: p.id, code: p.barcode! })), skipDuplicates: true });
    process.stdout.write(`\rproducts ${Math.min(start + BATCH, PRODUCTS)}/${PRODUCTS}`);
  }
  process.stdout.write("\n");

  const mk = async (email: string, name: string, role: "ADMIN" | "MANAGER" | "CASHIER") =>
    db.user.upsert({ where: { email }, update: { role, isActive: true }, create: { email, name, role, isActive: true } });
  const admin = await mk("load-admin@example.test", "Load Admin", "ADMIN");
  await mk("load-manager@example.test", "Load Manager", "MANAGER");
  const cashiers = [await mk("load-cashier1@example.test", "Cashier 1", "CASHIER"), await mk("load-cashier2@example.test", "Cashier 2", "CASHIER")];

  const cookieName = "authjs.session-token";
  const cookieFor = async (u: { id: string; role: string; email: string | null }) =>
    `${cookieName}=${await encode({ token: { id: u.id, sub: u.id, role: u.role, email: u.email }, secret, salt: cookieName, maxAge: 7 * 24 * 3600 })}`;

  const terminals = [];
  for (const [i, cashier] of cashiers.entries()) {
    const fingerprint = `load-terminal-${i + 1}`;
    const terminal = await db.terminal.upsert({
      where: { deviceFingerprint: fingerprint }, update: {}, create: { name: `Load Counter ${i + 1}`, deviceFingerprint: fingerprint },
    });
    let shift = await db.shift.findFirst({ where: { terminalId: terminal.id, status: "OPEN" } });
    if (!shift) {
      const actor = { id: cashier.id, role: "CASHIER" as const, email: cashier.email, name: cashier.name, permissions: [] as string[] };
      const opened = await openShift(actor, { terminalId: terminal.id, openingFloat: 500_000 }); // ₹5,000 float
      shift = await db.shift.findUniqueOrThrow({ where: { id: (opened as { id: string }).id } });
    }
    terminals.push({ terminalId: terminal.id, shiftId: shift.id, cashierId: cashier.id, cookie: await cookieFor(cashier) });
  }

  const sample = await db.product.findMany({
    where: { slug: { startsWith: "load-" } }, orderBy: { sortOrder: "asc" },
    select: { id: true, name: true, price: true, isLoose: true, qtyStepMilli: true, barcode: true, categorySlug: true },
    take: 20_000,
  });
  mkdirSync(resolve(OUT, ".."), { recursive: true });
  writeFileSync(OUT, JSON.stringify({
    createdAt: new Date().toISOString(), categories: CATEGORIES, searchTerms: THINGS.map(t => t.toLowerCase()),
    products: sample.filter((_, i) => i % Math.max(1, Math.floor(sample.length / 1000)) === 0).slice(0, 1000),
    terminals, adminCookie: await cookieFor(admin), pincode: "734001",
  }, null, 1));
  console.log(`seeded ${await db.product.count()} products, ${terminals.length} terminals/shifts -> ${OUT}`);
}

main().catch(e => { console.error(e); process.exit(1); }).finally(() => db.$disconnect());
