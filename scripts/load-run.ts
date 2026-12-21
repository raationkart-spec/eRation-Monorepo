/**
 * Node load runner: equivalent of tests/load/k6-all.js for machines without k6.
 *
 *   npx tsx scripts/load-run.ts --base=http://localhost:3200 --duration=120 --speed=10
 *   npx tsx scripts/load-run.ts --scenarios=pos_peak --speed=1 --duration=600
 *
 * Open-model arrivals (requests start on schedule regardless of latency, like k6's
 * constant-arrival-rate). --speed multiplies the plan's POS/online rates. Needs
 * tests/load/seed.json from scripts/load-seed.ts. Exits 1 when an SLO is missed.
 */
import { randomUUID } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

const flag = (n: string, d: string) => process.argv.find(a => a.startsWith(`--${n}=`))?.split("=")[1] ?? d;
const BASE = flag("base", "http://localhost:3200");
const SPEED = Number(flag("speed", "1"));
const DURATION_S = Number(flag("duration", "120"));
const ONLINE_SPEED = Number(flag("online-speed", "1")); // per-IP limiter is 20/min; keep 1 unless testing 429s
const SCENARIOS = flag("scenarios", "pos_peak,app_browse,online_burst").split(",");
const BROWSE_VUS = Number(flag("browse-vus", "50"));
// Current clients page the catalog (limit=40). --legacy=1 replays the old unpaginated calls (capped at 500 by the server).
const LEGACY = flag("legacy", "0") === "1";
const PAGE = LEGACY ? "" : "&limit=40";

type Product = { id: string; price: number; isLoose: boolean; qtyStepMilli: number };
const seed = JSON.parse(readFileSync(resolve(process.cwd(), "tests/load/seed.json"), "utf8")) as {
  products: Product[]; categories: string[]; searchTerms: string[]; pincode: string;
  terminals: { terminalId: string; shiftId: string; cookie: string }[];
};
const pick = <T,>(a: T[]) => a[Math.floor(Math.random() * a.length)];
const lineAmount = (price: number, qtyMilli: number) => Math.floor((price * qtyMilli * 2 + 1000) / 2000);

type Sample = { ms: number; status: number; err?: string };
const samples: Record<string, Sample[]> = {};
const record = (name: string, s: Sample) => (samples[name] ??= []).push(s);
const bodies: Record<string, Record<string, number>> = {};

async function call(name: string, path: string, init: RequestInit = {}) {
  const t0 = performance.now();
  try {
    const res = await fetch(BASE + path, init);
    const text = await res.text();
    record(name, { ms: performance.now() - t0, status: res.status });
    if (res.status >= 400) {
      const key = `${res.status} ${text.slice(0, 90)}`;
      (bodies[name] ??= {})[key] = (bodies[name][key] ?? 0) + 1;
    }
  } catch (e) {
    record(name, { ms: performance.now() - t0, status: 0, err: String(e) });
    (bodies[name] ??= {})[`network ${String(e).slice(0, 60)}`] = ((bodies[name] ?? {})[`network ${String(e).slice(0, 60)}`] ?? 0) + 1;
  }
}

function bill(t: (typeof seed.terminals)[number]) {
  const lines: { productId: string; qtyMilli: number }[] = [];
  const seen = new Set<string>();
  let total = 0;
  const n = 1 + Math.floor(Math.random() * 8);
  while (lines.length < n) {
    const p = pick(seed.products);
    if (seen.has(p.id)) continue;
    seen.add(p.id);
    const qtyMilli = p.isLoose ? p.qtyStepMilli * (2 + Math.floor(Math.random() * 38)) : 1000 * (1 + Math.floor(Math.random() * 3));
    lines.push({ productId: p.id, qtyMilli });
    total += lineAmount(p.price, qtyMilli);
  }
  const payments: object[] = [];
  if (total >= 200 && Math.random() < 0.4) {
    const upi = Math.floor(total / 2);
    payments.push({ method: "CASH", amount: total - upi, tenderedAmount: Math.ceil((total - upi) / 5000) * 5000 });
    payments.push({ method: "UPI", amount: upi, reference: `UPI${Math.floor(Math.random() * 1e9)}` });
  } else payments.push({ method: "CASH", amount: total, tenderedAmount: Math.ceil(total / 5000) * 5000 });
  return { idempotencyKey: randomUUID(), terminalId: t.terminalId, shiftId: t.shiftId, lines, payments };
}

const posSale = () => {
  const t = pick(seed.terminals);
  return call("pos_sale", "/api/admin/pos/sales", { method: "POST", headers: { "Content-Type": "application/json", Cookie: t.cookie }, body: JSON.stringify(bill(t)) });
};
const onlineOrder = () => {
  const uniq = [...new Set(Array.from({ length: 3 }, () => pick(seed.products.filter(p => !p.isLoose)).id))];
  return call("online_order", "/api/orders", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      items: uniq.map(productId => ({ productId, quantity: 1 + Math.floor(Math.random() * 2) })),
      customerName: "Load Test", customerPhone: `9${String(Math.floor(Math.random() * 1e9)).padStart(9, "0")}`,
      address: { line1: "Load test lane", city: "Siliguri", pincode: seed.pincode }, paymentMethod: "COD",
      channel: "ONLINE_MOBILE", idempotencyKey: randomUUID(),
    }),
  });
};
// Each virtual user gets its own client IP (x-forwarded-for) like real shoppers; the public catalog limiter is per IP.
const browseOnce = (vu: number) => {
  const h = { headers: { "x-forwarded-for": `10.1.${Math.floor(vu / 250)}.${(vu % 250) + 1}` } };
  const r = Math.random();
  if (r < 0.15) return call("catalog", "/api/config", h);
  if (r < 0.3) return call("catalog", "/api/categories", h);
  if (r < 0.7) return call("catalog", `/api/products?category=${pick(seed.categories)}${PAGE}`, h);
  if (r < 0.9) return call("search", `/api/products?search=${pick(seed.searchTerms)}${PAGE}`, h);
  return call("catalog", "/api/products/trending", h);
};

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
async function arrivals(perHour: number, fn: () => Promise<void>, until: number) {
  const gap = 3_600_000 / perHour;
  const inflight: Promise<void>[] = [];
  for (let next = Date.now(); next < until; next += gap) {
    await sleep(Math.max(0, next - Date.now()));
    inflight.push(fn());
  }
  await Promise.all(inflight);
}
async function browseUser(until: number, vu: number) {
  while (Date.now() < until) { await browseOnce(vu); await sleep(1000 + Math.random() * 2000); }
}

const pct = (xs: number[], p: number) => xs.length ? xs[Math.min(xs.length - 1, Math.ceil((p / 100) * xs.length) - 1)] : NaN;

async function main() {
  const until = Date.now() + DURATION_S * 1000;
  console.log(`load run base=${BASE} scenarios=${SCENARIOS} speed=x${SPEED} duration=${DURATION_S}s`);
  const jobs: Promise<unknown>[] = [];
  if (SCENARIOS.includes("pos_peak")) jobs.push(arrivals(300 * SPEED, posSale, until));
  if (SCENARIOS.includes("online_burst")) jobs.push(arrivals(20 * 12 * ONLINE_SPEED, onlineOrder, until)); // 20 per 5 min
  if (SCENARIOS.includes("app_browse")) for (let i = 0; i < BROWSE_VUS; i++) jobs.push(browseUser(until, i));
  await Promise.all(jobs);

  const slo: Record<string, number> = { pos_sale: 400, catalog: 200, search: 200, online_order: 1500 };
  let failed = false;
  const out: Record<string, unknown> = {};
  console.log("\nname          n     err   p50ms   p95ms   p99ms   max     SLO(p95)");
  for (const [name, s] of Object.entries(samples)) {
    const ok = s.filter(x => x.status >= 200 && x.status < 300).map(x => x.ms).sort((a, b) => a - b);
    const errs = s.length - ok.length;
    const p50 = pct(ok, 50), p95 = pct(ok, 95), p99 = pct(ok, 99);
    const pass = p95 <= slo[name] && errs === 0;
    if (!pass) failed = true;
    out[name] = { n: s.length, errors: errs, p50, p95, p99, max: ok.at(-1), slo: slo[name], pass, errorKinds: bodies[name] };
    console.log(`${name.padEnd(13)} ${String(s.length).padStart(5)} ${String(errs).padStart(5)} ${p50.toFixed(0).padStart(7)} ${p95.toFixed(0).padStart(7)} ${p99.toFixed(0).padStart(7)} ${(ok.at(-1) ?? NaN).toFixed(0).padStart(7)}   <${slo[name]} ${pass ? "PASS" : "FAIL"}`);
    for (const [k, v] of Object.entries(bodies[name] ?? {})) console.log(`    ${v}x ${k}`);
  }
  writeFileSync(resolve(process.cwd(), "tests/load/last-run.json"), JSON.stringify({ at: new Date().toISOString(), speed: SPEED, duration: DURATION_S, out }, null, 1));
  console.log("\nNow run: npx tsx scripts/reconcile.ts  (expect zero drift)");
  process.exit(failed ? 1 : 0);
}
main();
