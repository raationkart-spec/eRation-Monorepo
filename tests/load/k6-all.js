// QuickCart load test (P6-1). Scenarios mirror docs/INDUSTRY_READY_PLAN.md Phase 6:
//   pos_peak     300 POS bills/hour across 2 terminals (split tender + loose items)
//   app_browse   50 concurrent app users browsing + searching the catalog
//   online_burst 20 online COD orders in 5 minutes
//
//   k6 run -e BASE_URL=http://localhost:3200 tests/load/k6-all.js
//   k6 run -e SCENARIOS=pos_peak -e SPEED=20 -e DURATION=2m tests/load/k6-all.js
//
// Prerequisite: `npx tsx scripts/load-seed.ts` (writes tests/load/seed.json with ids + session cookies).
// SPEED multiplies the POS/online arrival rate (SPEED=1 is the real peak; use >1 to stress).
// See docs/LOAD_TEST.md.
import http from "k6/http";
import { check, sleep } from "k6";
import { Counter } from "k6/metrics";
import { randomBytes } from "k6/crypto";
import exec from "k6/execution";

const seed = JSON.parse(open("./seed.json"));
const BASE = __ENV.BASE_URL || "http://localhost:3200";
const SPEED = Number(__ENV.SPEED || 1);
const ONLINE_SPEED = Number(__ENV.ONLINE_SPEED || 1); // per-IP order limiter is 20/min
const DURATION = __ENV.DURATION || "10m";
const wanted = (__ENV.SCENARIOS || "pos_peak,app_browse,online_burst").split(",");

const stockErrors = new Counter("business_stock_errors");

const all = {
  pos_peak: {
    executor: "constant-arrival-rate", exec: "posSale",
    rate: Math.max(1, Math.round(300 * SPEED)), timeUnit: "1h", duration: DURATION,
    preAllocatedVUs: 10, maxVUs: 60,
  },
  app_browse: {
    executor: "constant-vus", exec: "browse", vus: 50, duration: DURATION,
  },
  online_burst: {
    executor: "constant-arrival-rate", exec: "onlineOrder",
    rate: Math.max(1, Math.round(20 * ONLINE_SPEED)), timeUnit: "5m", duration: DURATION,
    preAllocatedVUs: 5, maxVUs: 30,
  },
};

export const options = {
  scenarios: Object.fromEntries(Object.entries(all).filter(([k]) => wanted.includes(k))),
  thresholds: {
    "http_req_duration{name:pos_sale}": ["p(95)<400"],
    "http_req_duration{name:catalog}": ["p(95)<200"],
    "http_req_duration{name:search}": ["p(95)<200"],
    "http_req_duration{name:online_order}": ["p(95)<1500"],
    "http_req_failed{name:pos_sale}": ["rate<0.001"],
    "http_req_failed{name:online_order}": ["rate<0.01"],
    business_stock_errors: ["count==0"],
  },
};

const pick = (a) => a[Math.floor(Math.random() * a.length)];
const uuid = () => {
  const h = randomBytes(16);
  const x = Array.from(new Uint8Array(h)).map((b) => b.toString(16).padStart(2, "0")).join("");
  return `${x.slice(0, 8)}-${x.slice(8, 12)}-4${x.slice(13, 16)}-a${x.slice(17, 20)}-${x.slice(20, 32)}`;
};
const lineAmount = (price, qtyMilli) => Math.floor((price * qtyMilli * 2 + 1000) / 2000); // half-up

function buildBill(term) {
  const n = 1 + Math.floor(Math.random() * 8);
  const lines = [];
  let total = 0;
  const seen = new Set();
  while (lines.length < n) {
    const p = pick(seed.products);
    if (seen.has(p.id)) continue;
    seen.add(p.id);
    const qtyMilli = p.isLoose ? p.qtyStepMilli * (2 + Math.floor(Math.random() * 38)) : 1000 * (1 + Math.floor(Math.random() * 3));
    lines.push({ productId: p.id, qtyMilli });
    total += lineAmount(p.price, qtyMilli);
  }
  const payments = [];
  if (total >= 200 && Math.random() < 0.4) { // split tender: CASH + UPI
    const upi = Math.floor(total / 2);
    payments.push({ method: "CASH", amount: total - upi, tenderedAmount: Math.ceil((total - upi) / 5000) * 5000 });
    payments.push({ method: "UPI", amount: upi, reference: "UPI" + Math.floor(Math.random() * 1e9) });
  } else {
    payments.push({ method: "CASH", amount: total, tenderedAmount: Math.ceil(total / 5000) * 5000 });
  }
  return { idempotencyKey: uuid(), terminalId: term.terminalId, shiftId: term.shiftId, lines, payments };
}

export function posSale() {
  const term = pick(seed.terminals);
  const res = http.post(`${BASE}/api/admin/pos/sales`, JSON.stringify(buildBill(term)), {
    headers: { "Content-Type": "application/json", Cookie: term.cookie },
    tags: { name: "pos_sale" },
  });
  if (res.status === 409 && /stock/i.test(res.body)) stockErrors.add(1);
  check(res, { "sale 201": (r) => r.status === 201 });
}

// One client IP per virtual user (public catalog routes are limited per IP).
const vuIp = () => ({ "x-forwarded-for": `10.1.0.${(exec.vu.idInTest % 250) + 1}` });

export function browse() {
  const r = Math.random();
  if (r < 0.15) http.get(`${BASE}/api/config`, { tags: { name: "catalog" }, headers: vuIp() });
  else if (r < 0.3) http.get(`${BASE}/api/categories`, { tags: { name: "catalog" }, headers: vuIp() });
  else if (r < 0.7) http.get(`${BASE}/api/products?category=${pick(seed.categories)}&limit=40`, { tags: { name: "catalog" }, headers: vuIp() });
  else if (r < 0.9) http.get(`${BASE}/api/products?search=${pick(seed.searchTerms)}&limit=40`, { tags: { name: "search" }, headers: vuIp() });
  else http.get(`${BASE}/api/products/trending`, { tags: { name: "catalog" }, headers: vuIp() });
  sleep(1 + Math.random() * 2);
}

export function onlineOrder() {
  const items = [];
  for (let i = 0; i < 3; i++) items.push({ productId: pick(seed.products.filter((p) => !p.isLoose)).id, quantity: 1 + Math.floor(Math.random() * 2) });
  const uniq = [...new Map(items.map((i) => [i.productId, i])).values()];
  const res = http.post(`${BASE}/api/orders`, JSON.stringify({
    items: uniq, customerName: "Load Test", customerPhone: "9" + String(Math.floor(Math.random() * 1e9)).padStart(9, "0"),
    address: { line1: "Load test lane", city: "Siliguri", pincode: seed.pincode }, paymentMethod: "COD",
    channel: "ONLINE_MOBILE", idempotencyKey: uuid(),
  }), { headers: { "Content-Type": "application/json" }, tags: { name: "online_order" } });
  check(res, { "order 2xx": (r) => r.status >= 200 && r.status < 300 });
}
