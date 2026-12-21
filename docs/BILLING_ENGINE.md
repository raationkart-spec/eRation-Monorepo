# Billing Totals & Cash Engine

Pure TypeScript billing math shared by the Next.js server, web POS, and offline Electron desktop. Contains **no DB or React imports** and **no GST/tax logic** (all prices are MRP-inclusive).

- **Money:** integer **paise** (`100` paise = ₹1).
- **Quantities:** integer **milli-units** (`qtyMilli`, where `1 pc = 1000` and `0.375 kg = 375`).
- **Errors:** all validation failures throw a typed `BillingError` with a `code` (`BillingErrorCode`).

---

## `lib/billing/totals.ts`

### `computeLine({ unitPrice, qtyMilli, lineDiscount?, pricePerQtyMilli? })`
Computes `{ gross, lineDiscount, net }` in integer paise for a single line.
- `gross = roundHalfUp(unitPrice * qtyMilli / pricePerQtyMilli)`. The denominator defaults to 1000. Barcode pack rates can use the pack quantity as the denominator.
- `lineDiscount` is `{ type: "PCT", bps } | { type: "FLAT", amount }` (`bps` in `[0, 10000]`).
- Throws `BillingError` on non-integers, `qtyMilli <= 0`, negative prices, or discounts exceeding `gross`.

### `computeBill({ lines, billDiscount?, roundOffMode })`
Computes full bill totals across `lines` (each `{ mrp, unitPrice, qtyMilli, lineDiscount? }`):
- `subtotal`: sum of line `gross` amounts.
- `lineDiscountTotal`: sum of line discounts.
- `billDiscount`: bill-level discount applied to `subtotal - lineDiscountTotal`, apportioned across lines using the **largest-remainder (Hamilton) method** so per-line `billDiscount` values are integers summing exactly to `billDiscount`.
- `roundOff`: signed paise adjustment according to `roundOffMode` (`"NEAREST_RUPEE" | "NONE" | "DOWN_RUPEE"`).
- `payable`: `subtotal - lineDiscountTotal - billDiscount + roundOff`.
- `mrpSavings`: `max(0, Σ roundHalfUp(mrp * qtyMilli / 1000) - payable)`.

### `refundForReturnedQty(line, returnedQtyMilli, alreadyReturnedQtyMilli = line.returnedQtyMilli ?? 0)`
Computes the exact refund in paise for a full or partial return of a billed line using its apportioned `net` amount. Uses cumulative difference rounding so sequential partial returns never sum to more than `line.net`.

---

## `lib/billing/cash.ts`

### `computeChange({ payable, tendered })`
Returns `{ payable, tendered, change }`. Throws `INSUFFICIENT_TENDERED` if `tendered < payable`.

### `addTenderedNote(current, note)`
Adds a tapped note/coin (`note` in paise, `> 0`) to `current` tendered paise.

### `suggestChangeNotes(changePaise, denominationsRupees = [2000, 500, 200, 100, 50, 20, 10, 5, 2, 1], available?)`
Greedily breaks `changePaise` into `{ notes: { denom, count }[], remainder }` (`denom` in rupees, `remainder` in paise). Respects optional `available: Record<number, number>` drawer counts.

### `applyShortChange({ change, giveAmount, maxWriteOff })`
Returns the write-off (`change - giveAmount`) in paise when giving less change than owed (e.g. ₹150 instead of ₹153). Throws `WRITE_OFF_EXCEEDS_CAP` if `writeOff > maxWriteOff`.
