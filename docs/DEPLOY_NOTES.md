# Deploy notes (pending production rollout)

## Baseline migration
`prisma/migrations/20260920000000_initial_schema` was added so a fresh database can be built from migrations alone.
The production database already has these tables, so **before** running `prisma migrate deploy` in production, mark the baseline as applied:

```bash
npx prisma migrate resolve --applied 20260920000000_initial_schema
npx prisma migrate deploy
```

Run this against a Neon branch of production first and check that `prisma migrate diff --from-url $DATABASE_URL --to-schema-datamodel prisma/schema.prisma` is empty.

## Legacy Excel imports
Imports committed before the ledger-based rollback have only absolute stock snapshots. Rolling one back now returns 409 instead of overwriting stock, because the old behaviour wiped sales made after the import.
