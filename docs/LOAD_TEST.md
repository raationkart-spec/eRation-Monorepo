# Load test (P6-1)

> **Latest result (re-run on the integration code with the paginated, cached catalog): all SLOs met in a single process, zero drift.** See "Results, second run" below. The first-run tables are kept for history.

Goal from `INDUSTRY_READY_PLAN.md` Phase 6: prove the system handles the store's peak, with **zero stock or ledger drift** afterwards.

## Scenarios

| Name | Plan | Implementation |
|---|---|---|
| `pos_peak` | 300 POS bills per hour across 2 terminals, using the real `POST /api/admin/pos/sales` with open shifts, 1 to 8 lines per bill, about 4% loose (weighed) items, 40% split tender (cash + UPI) | open-model arrivals, bills spread over 2 terminals / 2 cashiers, fresh idempotency key per bill |
| `app_browse` | 50 concurrent app users browsing and searching | 50 looping users, 1 to 3 s think time: config, categories, category pages (`limit=40`, as the shop and app call it), search (`limit=40`), trending. Each user sends its own `x-forwarded-for` because the public catalog routes are limited to 120/min per IP. `--legacy=1` replays the old unpaginated calls |
| `online_burst` | 20 online COD orders in 5 minutes | `POST /api/orders` guest orders, 1 to 3 items, pincode 734001 |

## SLOs

| Metric | Target |
|---|---|
| POS sale (`pos_sale`) p95 | **< 400 ms** |
| Catalog / config / category reads (`catalog`) p95 | **< 200 ms** |
| Search (`search`) p95 | < 200 ms |
| Online order p95 | < 1500 ms |
| HTTP errors on sales | 0 |
| `scripts/reconcile.ts` after the run | **No ledger drift found.** |

## Files

| File | Purpose |
|---|---|
| `scripts/load-seed.ts` | Seeds ~10,000 products with barcodes and stock, 2 terminals, 2 cashiers (+ manager, admin), open shifts with a ₹5,000 float, one serviceable pincode. Writes `tests/load/seed.json` (git-ignored) with ids and **ready-made session cookies** signed with `AUTH_SECRET`, so the scripts need no login flow. Refuses a non-local `DATABASE_URL` unless `LOAD_SEED_ALLOW_REMOTE=1` |
| `tests/load/k6-all.js` | k6 script with the three scenarios and the SLO thresholds |
| `scripts/load-run.ts` | Equivalent plain-`fetch` runner for machines without k6; exits 1 if an SLO is missed |
| `scripts/reconcile.ts` | Drift checker (stock ledger, party ledger, payments, drawer, returns) |

## How to run

**Never point this at production.** Use a throwaway local database or a Neon branch. The seed script and the load scripts write real bills.

```bash
# 1. throwaway DB
createdb -h localhost -U postgres quickcart_load
export U=postgresql://postgres@localhost:5432/quickcart_load
export DATABASE_URL=$U DIRECT_URL=$U AUTH_SECRET=loadtest-secret-loadtest-secret-1234 NEXTAUTH_URL=http://localhost:3200
npx prisma migrate deploy

# 2. seed (about 3 s)
npx tsx scripts/load-seed.ts            # --products=10000 by default

# 3. production build; the env above is set explicitly so .env is not used
npx next build
NODE_ENV=production npx next start -p 3200

# 4. make sure the server really uses the throwaway DB
curl -s localhost:3200/api/config       # minOrderValue is 0 because the seed sets it
psql postgresql://postgres@localhost:5432/postgres -c "select datname,count(*) from pg_stat_activity where datname like 'quickcart%' group by 1"

# 5a. with k6 (real plan rates, 10 minutes)
k6 run -e BASE_URL=http://localhost:3200 tests/load/k6-all.js
#     stress: 20x POS rate for 2 minutes
k6 run -e BASE_URL=http://localhost:3200 -e SPEED=20 -e DURATION=2m tests/load/k6-all.js
# 5b. without k6
npx tsx scripts/load-run.ts --duration=300 --speed=1      # the plan's real rates
npx tsx scripts/load-run.ts --duration=120 --speed=60     # stress: 60x POS rate

# 6. drift check
npx tsx scripts/reconcile.ts            # expect: No ledger drift found.
```

Notes:
- `--speed` / `SPEED` multiplies only the POS arrival rate. The online-order rate stays at the real 20 per 5 minutes because `POST /api/orders` is rate limited to 20/min per IP (a single load generator would otherwise just measure the limiter). Use `--online-speed` to push it.
- The POS checkout limiter allows 180 sales/min per cashier. With 2 cashiers the highest meaningful rate is about 360/min (`--speed=70`); above that you will see `429` by design.
- k6 and the Node runner use the same bill generator (half-up line rounding, `NONE` round-off), so the tendered amounts always match the server-computed bill.
- Re-seeding is idempotent (products are keyed `load-<n>`); a new run needs fresh shifts only if you closed them.

## Results

Run on a developer laptop (Linux, Node 26, local PostgreSQL 17 on the same machine, production build, `next start`, single process). Neon adds network latency to every query (typically 5 to 20 ms per round trip within the same region), so treat these as the application-side floor, and **repeat the run against a Neon staging branch before go-live**.

All numbers are ms, `pos_sale` = `POST /api/admin/pos/sales` (split tender, loose items, real idempotency keys), against 10,000 products. The laptop was shared with other developer tooling (load average 3 to 8 on 16 cores), so absolute numbers carry noise; the *shape* is what matters.

| Run | Scenarios | n | errors | p50 | p95 | p99 | max | SLO |
|---|---|---:|---:|---:|---:|---:|---:|---|
| A. POS alone, 300 bills/min (**60x** the plan, 90 s) | `pos_sale` | 450 | 0 | 31 | **40** | 47 | 98 | PASS (< 400) |
| B. App users alone, 50 users (60 s) | `catalog` | 1,196 | 0 | 40 | **108** | 580 | 630 | PASS (< 200) |
| | `search` | 287 | 0 | 41 | **129** | 533 | 586 | PASS (< 200) |
| C. Plan rates, all three at once (300 s: 300 bills/h, 50 users, 20 orders/5 min) | `pos_sale` | 25 | 0 | 60 | 1,097 | 2,586 | 2,586 | **FAIL** |
| | `catalog` | 5,801 | 0 | 39 | 207 | 662 | 1,233 | **FAIL** (marginal) |
| | `search` | 1,496 | 0 | 37 | 273 | 615 | 918 | FAIL |
| | `online_order` | 20 | 0 | 31 | 124 | 1,041 | 1,041 | PASS |
| D. All three, POS at 20x (90 s, quieter machine) | `pos_sale` | 150 | 0 | 49 | 231 | 403 | 864 | PASS |
| | `catalog` / `search` | 1,771 / 458 | 0 | 41 / 42 | 143 / 126 | 793 / 667 | | PASS |
| E. All three, POS at 60x (120 s) | `pos_sale` | 600 | 0 | 46 | 2,308 | 3,785 | 4,287 | FAIL |
| | `catalog` / `search` | 2,319 / 574 | 0 | 42 / 41 | 386 / 543 | | | FAIL |

**Correctness: zero drift.** `scripts/reconcile.ts` was run after every stage and at the end: `No ledger drift found.` The final database held 2,944 POS bills and 124 online orders, 13,850 stock movements and 4,150 cashbook entries, 0 sale errors and no oversell.

**Reading the numbers.**
- POS sales are fast: p95 40 ms at 60x the planned load when the process is not shared with anything else, and the 300 bills/hour peak is only about 1 bill every 12 seconds.
- The catalog reads pass on their own (B). Runs C to E fail only when the 50 browsing users share one Node process with the POS: every category page is a ~770 KB JSON response (1,250 products) and `GET /api/products` with no filter is about 6 MB, so the browse traffic keeps the single `next start` event loop busy (about 20 requests/s of large JSON) and the POS sale requests queue behind it (p50 stays 46 to 60 ms, the tail does not).
- On Vercel each request runs on its own function instance, so POS sales will not queue behind catalog traffic the way they do in this single-process test, but the same payloads cost bandwidth, cold starts and DB time. That is why the catalog fixes below matter more than POS tuning.
- Online orders: 20 orders in 5 minutes, 0 errors, p95 124 ms (run C). At higher arrival rates a single client IP is rejected by the 20/min `order-create` limiter (`429`), which is intended.
- Fixing the load test itself: the first stress attempt showed `online_order` failing with `429` only because the runner sent orders at 20x the plan from one IP. The runner now keeps the online rate at the plan's rate unless `--online-speed` is given.

**Verdict against the SLOs.** POS sale p95 < 400 ms: **met** whenever the POS has a process to itself and at 20x plan with browse traffic. Catalog p95 < 200 ms: **met** in isolation (108 ms), **not met** when the same process is also serving POS sales (207 to 386 ms). The remaining gap is the unbounded catalog response (O1 in `SECURITY.md` 8.3), which is in the storefront files owned by another workstream. Re-run on a Neon staging branch before go-live.


## Results, second run (integration code: paginated + cached catalog, public rate limiter)

Setup as before: `next build && NODE_ENV=production next start -p 3200`, single process, throwaway database `quickcart_load2` (10,000 products, 2 terminals), local PostgreSQL on the same laptop (load average about 4 to 5 from other tooling). Before sending load the server was verified to use the throwaway DB: `/api/config` returned the seed's `minOrderValue: 0` and `pg_stat_activity` showed connections only to `quickcart_load2`. Runs are all three scenarios at once.

| Run | Scenario | n | errors | p50 | p95 | p99 | max | SLO |
|---|---|---:|---:|---:|---:|---:|---:|---|
| 1. Plan rates (300 s: 300 bills/h, 50 users, 20 orders/5 min) | `pos_sale` | 25 | 0 | 40 | **67** | 934 | 934 | PASS (< 400) |
| | `catalog` | 6,061 | 0 | 3 | **5** | 9 | 619 | PASS (< 200) |
| | `search` | 1,439 | 0 | 3 | **101** | 243 | 1,069 | PASS (< 200) |
| | `online_order` | 20 | 0 | 24 | 93 | 831 | 831 | PASS (< 1500) |
| 2. POS at 20x (120 s) | `pos_sale` | 200 | 0 | 34 | **49** | 92 | 723 | PASS |
| | `catalog` / `search` | 2,428 / 581 | 0 | 3 / 3 | **5 / 127** | 604 / 398 | | PASS |
| 3. POS at 60x (120 s, 300 bills/min) | `pos_sale` | 600 | 0 | 32 | **70** | 232 | 413 | PASS |
| | `catalog` / `search` | 2,446 / 589 | 0 | 3 / 3 | **11 / 105** | 140 / 230 | | PASS |
| 4. Legacy unpaginated calls, POS at 20x (90 s, `--legacy=1`) | `pos_sale` | 150 | 0 | 38 | 185 | 990 | 1,426 | PASS |
| | `catalog` / `search` | 1,766 / 473 | 0 | 5 / 6 | 55 / **205** | 625 / 637 | | search marginal FAIL |

Compared with the first run (same laptop, same method): at plan rates the combined catalog p95 went from 207 ms to **5 ms** and POS sale p95 from 1,097 ms to **67 ms**; at POS 60x the catalog p95 went from 386 ms to **11 ms** and POS sale p95 from 2,308 ms to **70 ms**. The earlier failures were the unbounded 770 KB to 6 MB catalog responses keeping the single event loop busy; pages of 40 products, the server-side query cache (`cachedCatalogQuery`, 60 s) and the `s-maxage` headers remove that. Note that in this single-process run there is no CDN, so the speed-up comes from the server cache and small payloads alone.

No catalog route needed profiling or further fixes: the SLO holds. The only soft spot is run 4: callers that still omit `limit` get up to 500 products per response (the legacy cap, still about 60 KB per 40 rows times 12), and search p95 reached 205 ms next to 20x POS traffic. Every first-party client (shop, mobile app, POS labels/stock audit pickers) now sends `limit`; keep it that way.

The public catalog limiter (120/min per IP) is invisible to this test because each simulated user has its own IP. Behind a shared NAT (a store Wi-Fi with 50 shoppers) 50 users make about 25 requests/min each at the planned think time, which fits per-user but not per-NAT; if that matters, raise `PUBLIC_CATALOG_LIMIT` in `lib/publicRateLimit.ts`.

**Correctness: zero drift.** `npx tsx scripts/reconcile.ts` after all four runs: `No ledger drift found.` The database held 1,017 orders (POS bills plus online) and 4,576 stock movements, 0 sale errors.

Still to do before go-live: repeat on a Neon staging branch (network latency per query) and with k6 on a separate machine.

## Findings and fixes

| # | Finding | Action |
|---|---|---|
| L1 | **Missing indexes.** `OrderItem.originalLineId` (used by return processing and by `reconcile.ts` to sum returned quantities), `OrderStatusHistory.orderId` (read on every order detail / admin order list) and `Address.userId` had no index and showed up as sequential scans in `pg_stat_user_tables` after the run | Fixed: migration `20261225000000_load_test_indexes` plus the matching `@@index` in `schema.prisma`; `prisma migrate diff` is clean. Additive, no data change |
| L2 | **`GET /api/admin/products` ignores search and always returns the whole catalog**: 8.7 MB and 0.8 s at 10k SKUs (and `/api/admin/products/export` 7 MB, 1.3 s) | Fixed (backwards compatible): optional `q`, `limit` (max 500) and `cursor`. Admin screens that call it without params still get the full list, so migrating them to paging is a follow-up |
| L3 | **Public catalog endpoints are uncached**, so every one of 50 app users hits the database and re-serialises ~770 KB per category page | Mitigated: `Cache-Control: public, s-maxage=15, stale-while-revalidate=60` on `/api/products`, `/api/products/[slug]`, `/api/categories`, `/api/banners`, `/api/bundles`, `/api/flash-deals` in `next.config.ts` (Vercel CDN absorbs repeats; checkout re-validates price and stock). Not measurable on a local `next start` because there is no CDN in front of it |
| L4 | **`GET /api/products` is unbounded** (6 MB for 10k SKUs; 770 KB per category) and is the reason the catalog SLO fails under combined load | **Fixed** by the catalog workstream (cursor pagination, legacy no-param calls capped at 500, server cache, CDN headers); verified by the second run above |
| L5 | Not a bottleneck: `DocumentSeries` invoice counter, stock row locks, the idempotency insert and the cashbook posting all held up at 300 bills/min across 2 shifts with p99 under 50 ms and no errors (run A) | none |
| L6 | `pos-checkout` is limited to 180 sales/min per cashier (`429` above that). Far above the plan's 5/min per counter, but a bulk replay from one terminal after a long outage (offline queue sync) could hit it | Watch after the first offline day; raise if the queue sync reports `429` |
