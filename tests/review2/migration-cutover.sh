#!/usr/bin/env bash
# Review2: rehearse the production cutover on a LOCAL throwaway Postgres (never the repo .env DB).
# Usage: PRISMA=/path/to/node_modules/.bin/prisma bash tests/review2/migration-cutover.sh
# Prod model: schema as on `main` created by `db push` (no _prisma_migrations), then
# `migrate resolve --applied <baseline>` + `migrate deploy` (docs/GO_LIVE.md 1B step 3).
set -euo pipefail
cd "$(dirname "$0")/../.."
P="${PRISMA:-npx prisma}"
A=postgresql://postgres@localhost:5432
D=quickcart_review2_cutover
T=$(mktemp -d)
psql $A/postgres -qc "DROP DATABASE IF EXISTS $D" -c "CREATE DATABASE $D"
export DATABASE_URL=$A/$D DIRECT_URL=$A/$D
mkdir -p $T/main && git show main:prisma/schema.prisma > $T/main/schema.prisma
$P db push --schema $T/main/schema.prisma --skip-generate >/dev/null
psql $DATABASE_URL -q -v ON_ERROR_STOP=1 -f tests/review2/migration-legacy-seed.sql >/dev/null

echo "== 1. overflow pre-flight: stockQty=3,000,000 must abort retail_core and leave the DB untouched"
psql $DATABASE_URL -qc "UPDATE \"Product\" SET \"stockQty\"=3000000 WHERE id='p5'"
$P migrate resolve --applied 20260920000000_initial_schema >/dev/null
if $P migrate deploy >/dev/null 2>&1; then echo "UNEXPECTED: deploy succeeded"; exit 1; fi
psql $DATABASE_URL -tAc "select count(*) from information_schema.columns where table_name='Product' and column_name='stockQty'" | grep -qx 1 && echo "ok: rolled back cleanly (stockQty column intact)"
out=$($P migrate deploy 2>&1 || true); echo "$out" | grep -q P3009 && echo "ok: further deploys blocked (P3009) until migrate resolve --rolled-back"
$P migrate resolve --rolled-back 20261222000000_retail_core >/dev/null
psql $DATABASE_URL -qc "UPDATE \"Product\" SET \"stockQty\"=5 WHERE id='p5'"

echo "== 2. clean deploy + drift"
$P migrate deploy >/dev/null
$P migrate diff --from-url "$DIRECT_URL" --to-schema-datamodel prisma/schema.prisma --exit-code >/dev/null && echo "ok: no schema drift"

echo "== 3. legacy delivered online COD orders (COLLECTED) must be backfilled with Payment rows by the migrations"
n=$(psql $DATABASE_URL -tAc "SELECT count(*) FROM \"Order\" o WHERE o.\"paymentStatus\"='COLLECTED' AND NOT EXISTS (SELECT 1 FROM \"Payment\" p WHERE p.\"orderId\"=o.id AND p.status='COLLECTED')")
echo "legacy collected orders without payment rows (=> 'payment' drift rows in /api/cron/integrity + scripts/reconcile.ts): $n"
if [ "$n" -eq 0 ]; then echo "ok: section 3 clean"; else echo "FAIL: $n unbackfilled"; fi
psql $A/postgres -qc "DROP DATABASE $D"; rm -rf $T
