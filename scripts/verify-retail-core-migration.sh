#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")/.."
scratch="$(mktemp -d)"
database="quickcart_retail_migration_test_$$"
admin_url=postgresql://postgres@localhost:5432/postgres
export DATABASE_URL="postgresql://postgres@localhost:5432/$database"
export DIRECT_URL="$DATABASE_URL"
migration=20261222000000_retail_core

psql "$admin_url" -v ON_ERROR_STOP=1 -c "CREATE DATABASE $database"
trap 'psql "$admin_url" -v ON_ERROR_STOP=1 -c "DROP DATABASE $database"; rm -rf "$scratch"' EXIT

cp prisma/schema.prisma "$scratch/"
mkdir "$scratch/migrations"
for folder in prisma/migrations/*/; do
  if [[ "$(basename "$folder")" != "$migration" ]]; then
    cp -R "$folder" "$scratch/migrations/"
  fi
done
npx prisma migrate deploy --schema "$scratch/schema.prisma"

psql "$DATABASE_URL" -v ON_ERROR_STOP=1 <<'SQL'
INSERT INTO "Category" (id, name, slug, emoji, "updatedAt")
VALUES ('cat-fixture', 'Migration', 'fixture', 'x', now());
INSERT INTO "Product" (id, name, slug, "categorySlug", unit, mrp, price, "stockQty", "lowStockThreshold", emoji, tags, barcode, "updatedAt")
VALUES ('product-fixture', 'Fixture', 'fixture', 'fixture', '1 kg', 200, 100, 9, 3, 'x', ARRAY[]::text[], '001234', now()),
       ('negative-fixture', 'Negative fixture', 'negative-fixture', 'fixture', '1 pc', 200, 100, -2, 5, 'x', ARRAY[]::text[], NULL, now());
INSERT INTO "StockMovement" (id, "productId", delta, "beforeQty", "afterQty", type)
VALUES ('movement-fixture', 'product-fixture', -2, 11, 9, 'SALE_POS');
INSERT INTO "Order" (id, "orderNumber", "customerName", "customerPhone", "addressLine", subtotal, "deliveryFee", total, "updatedAt")
VALUES ('order-fixture', 'MIGRATION-FIXTURE', 'Fixture', '1234567890', 'Fixture', 200, 0, 200, now());
INSERT INTO "OrderItem" (id, "orderId", "productId", name, unit, emoji, price, mrp, quantity, subtotal)
VALUES ('item-fixture', 'order-fixture', 'product-fixture', 'Fixture', '1 kg', 'x', 100, 200, 2, 200);
SQL

cp -R "prisma/migrations/$migration" "$scratch/migrations/"
npx prisma migrate deploy --schema "$scratch/schema.prisma"
npx prisma migrate deploy --schema "$scratch/schema.prisma"
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 <<'SQL'
DO $$
BEGIN
  ASSERT EXISTS (SELECT FROM "Product" WHERE id = 'product-fixture'
    AND "stockMilli" = 9000 AND "lowStockMilli" = 3000 AND "openingStockMilli" = 11000 AND barcode = '001234');
  ASSERT EXISTS (SELECT FROM "Product" WHERE id = 'negative-fixture'
    AND "stockMilli" = -2000 AND "openingStockMilli" = -2000);
  ASSERT EXISTS (SELECT FROM "StockMovement" WHERE id = 'movement-fixture'
    AND "deltaMilli" = -2000 AND "beforeMilli" = 11000 AND "afterMilli" = 9000);
  ASSERT EXISTS (SELECT FROM "OrderItem" WHERE id = 'item-fixture' AND quantity = 2 AND "qtyMilli" = 2000);
  ASSERT EXISTS (SELECT FROM "ProductBarcode" WHERE "productId" = 'product-fixture'
    AND code = '001234' AND "unitMultiplierMilli" = 1000);
END $$;

UPDATE "Product" SET barcode = '004321' WHERE id = 'product-fixture';
DO $$
BEGIN
  ASSERT EXISTS (SELECT FROM "ProductBarcode" WHERE "productId" = 'product-fixture'
    AND code = '004321' AND "unitMultiplierMilli" = 1000);
  ASSERT NOT EXISTS (SELECT FROM "ProductBarcode" WHERE code = '001234');
  BEGIN
    UPDATE "ProductBarcode" SET "priceOverride" = 201 WHERE code = '004321';
    RAISE EXCEPTION 'Expected override above MRP to fail';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  UPDATE "ProductBarcode" SET "priceOverride" = 200 WHERE code = '004321';
  BEGIN
    UPDATE "Product" SET mrp = 199 WHERE id = 'product-fixture';
    RAISE EXCEPTION 'Expected MRP below the existing override to fail';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
END $$;
SQL
