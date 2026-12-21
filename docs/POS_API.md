# POS server API

All routes are under `/api/admin`. Staff routes require an active staff session. A paired desktop can also send `X-Terminal-Token` on terminal-scoped requests. The staff session determines the cashier and permissions. All amounts are integer paise. Item quantities are integer milli-units. Denomination entries use integer rupees in `denom` and a note or coin count in `count`.

Errors have the shape `{ "error": "…" }`. Typical responses are `400` for invalid input or a mismatched total, `401` for invalid credentials, `403` for missing permission or approval, `404` for an unknown resource, `409` for conflicts such as a closed shift, expired batch, shortage or exceeded credit limit, and `423` for a locked PIN. Checkout stock errors can also include `productId`, `available` and `requested` in milli-units.

## Terminals and shifts

| Method | Path | Request and response |
| --- | --- | --- |
| POST | `/pos/terminals/pair` | Admin submits `{"action":"create","name":"Counter 1","storeId":"main"}`. Returns `201 {"terminal":{"id":"terminal-1","name":"Counter 1","storeId":"main","lastSeenAt":null},"code":"<32 hex characters>","expiresAt":"<ISO timestamp>"}`. The code expires in 10 minutes. |
| POST | `/pos/terminals/pair` | Desktop submits `{"action":"exchange","code":"<pairing code>","deviceFingerprint":"desktop-1"}`. Returns `200 {"terminal":{…},"token":"<terminal token>"}`. The exchange consumes the code and returns the token once. |
| GET | `/pos/terminals` | Returns `200 {"terminals":[{"id":"terminal-1","name":"Counter 1","storeId":"main","lastSeenAt":"<ISO timestamp>"}]}`. |
| POST | `/pos/shifts/open` | `{"terminalId":"terminal-1","openingFloat":10000,"denominations":[{"denom":100,"count":1}]}`. Returns `201` with the shift. Denominations are optional and must add up to the opening float when supplied. One open shift per terminal. |
| GET | `/pos/shifts/current?terminalId=terminal-1` | Returns `200 {"shift":{"id":"shift-1","status":"OPEN","expectedCash":10000,…},"shifts":[…]}`. With zero or multiple matching shifts, `shift` is null. With no terminal filter, matches the caller's open shifts. |
| GET | `/pos/shifts?terminalId=terminal-1&before=<ISO timestamp>` | Manager or admin. Both filters are optional. Returns `200 {"shifts":[{"id":"shift-1","status":"CLOSED","expectedCash":16150,"countedCash":16000,"variance":-150,…}]}`. Up to 50 shifts, newest first. |
| POST | `/pos/shifts/close` | `{"terminalId":"terminal-1","shiftId":"shift-1","countedCash":[{"denom":100,"count":1},{"denom":20,"count":3}]}`. Returns `200` with the closed shift, counted cash, signed variance and stored `zReport`. |
| GET | `/pos/shifts/shift-1/report?type=X` | Returns the report below. `X` is the live snapshot. `Z` reads the closeout snapshot and returns `409` while the shift is open. |

An opening float is the first drawer entry. Expected cash equals the signed balance of drawer entries in the shift. Variance is counted cash minus expected cash. For current shifts, cashiers see their own shift. Managers and admins can inspect a terminal's current shift and close it. Closing and posting drawer transactions lock the same shift.

Example close report for a shift that opened with ₹100, took ₹60 cash and ₹40 UPI, and then received ₹1.50 in drawer cash.

```json
{
  "type": "Z",
  "shiftId": "shift-1",
  "terminalId": "terminal-1",
  "cashierId": "cashier-1",
  "openedAt": "2026-12-21T08:30:00.000Z",
  "closedAt": "2026-12-21T12:30:00.000Z",
  "openingFloat": 10000,
  "expectedCash": 16150,
  "countedCash": 16000,
  "variance": -150,
  "counts": {"sales": 1, "returns": 0, "voids": 0},
  "salesByTender": {"CASH": 6000, "UPI": 4000, "CARD": 0, "CREDIT": 0, "OTHER": 0},
  "refundsByTender": {"CASH": 0, "UPI": 0, "CARD": 0, "CREDIT": 0, "OTHER": 0},
  "totalsByTender": {"CASH": 6000, "UPI": 4000, "CARD": 0, "CREDIT": 0, "OTHER": 0},
  "discountTotal": 0,
  "roundOffTotal": 0,
  "pettyByCategory": {},
  "khataCollected": 0,
  "topItems": [{"productId":"p-1","name":"Rice","qtyMilli":1000,"amount":10000}]
}
```

Sales and void counts are disjoint. Tender totals are sales less refunds during the shift. Discount and round-off totals count unvoided sales. Top items are ranked by net sales value after returns and omit items with nonpositive net quantity. The stored Z snapshot remains fixed if a manager posts a reversal in a later shift.

## Sales

`POST /pos/sales` requires `pos.sale` and the caller's open shift. Example split tender sale.

```json
{
  "idempotencyKey": "d6dee5f4-79e4-4162-9fff-acd56256cf6f",
  "terminalId": "terminal-1",
  "shiftId": "shift-1",
  "lines": [{"productId":"p-1","qtyMilli":1000}],
  "payments": [
    {"method":"CASH","amount":6000,"tenderedAmount":10000},
    {"method":"UPI","amount":4000,"reference":"UPI123"}
  ],
  "notes": "Counter sale"
}
```

- The key may also be sent in `Idempotency-Key` or `X-Idempotency-Key`. A same-cashier replay returns the original `201` and `X-Idempotent-Replay: true`. A changed checkout under the same key returns `409`. Clients should retain the same ordered lines and tenders when retrying.
- The POS catalog at `GET /pos/products` exposes `barcodes[].id` and `trackBatch`. `GET /pos/products/p-1/batches` returns `{"batches":[{"id":"batch-1","batchNo":"LOT1","expiryDate":"2027-01-01T00:00:00.000Z","mrp":11000,"qtyMilli":2000}]}` for eligible lots in expiry order.
- A line can also send `barcodeId`, `batchId`, `unitPrice` and `lineDiscount`. `qtyMilli` is the total quantity in base units after applying any pack multiplier. A configured barcode pack price is billed exactly for the selected number of packs. `unitPrice` is per base unit and an override requires `pos.price_override`. The API enforces the MRP. For auto-selected lots with different MRPs, one submitted line uses the lowest MRP among its lots. Choose separate explicit lot lines to charge distinct prices. Explicit batches must belong to the product and unexpired lots default to first expiry first out. A line can split into several invoice items when fulfilled across batches.
- Line and bill discounts use `{"type":"PCT","bps":1000}` for 10%, or `{"type":"FLAT","amount":250}` for ₹2.50. They require `pos.discount`. The effective cap includes reductions from overriding the catalog price. Store defaults are 20% maximum discount and `NONE` rupee rounding.
- A payment may use `CASH`, `UPI`, `CARD` or `CREDIT`. Cash requires the amount tendered. Tender amounts must add up to the server-computed bill before short change. A zero bill accepts an empty payment array. For credit include `partyId` and `pos.credit_sale`. Over-limit credit requires `pos.credit_override`. Tender cashbook accounts are CASH_DRAWER, UPI and BANK for CASH, UPI and CARD respectively. CREDIT debits khata.
- Optional `shortChangeWriteOff` requires `pos.discount` and exactly one cash tender. For example, `300` means giving ₹3 less than the computed change. The client sends the regular cash amount and the server adds ₹3 to the signed round-off and recorded cash portion. The default cap is 500 paise. The invoice, actual change, drawer, and audit entry use the same adjustment.

The `201` body is a receipt DTO that can be passed directly to `buildReceiptModel`. Key fields from the example response follow.

```json
{
  "id": "sale-1",
  "orderId": "sale-1",
  "orderNumber": "SM/26-27/000123",
  "billNo": "SM/26-27/000123",
  "invoiceNumber": "SM/26-27/000123",
  "storeName": "QuickCart",
  "cashierName": "Cashier",
  "customerName": "Walk-in Customer",
  "createdAt": "2026-12-21T09:00:00.000Z",
  "shiftId": "shift-1",
  "terminalId": "terminal-1",
  "subtotal": 10000,
  "discount": 0,
  "billDiscount": 0,
  "roundOff": 0,
  "total": 10000,
  "dueAmount": 0,
  "amountPaid": 10000,
  "cashTendered": 10000,
  "changeGiven": 4000,
  "items": [{"id":"line-1","productId":"p-1","name":"Rice","qtyMilli":1000,"unit":"kg","uom":"KG","price":10000,"amount":10000,"net":10000}],
  "payments": [
    {"method":"CASH","amount":6000,"tendered":10000,"changeDue":4000,"reference":null},
    {"method":"UPI","amount":4000,"tendered":null,"changeDue":null,"reference":"UPI123"}
  ]
}
```

`POST /pos/orders` keeps the old `{items,payment,customer,notes}` body and `{success,order,payment,receipt}` response. It infers the one open shift belonging to the cashier and computes the single payment from the catalog subtotal, with legacy rounding behavior. During cutover, pair the terminal and open the cashier's shift before using the old checkout. `GET /pos/orders/{id}/receipt` accepts an internal ID, tracking number, or invoice number and returns `{success,receipt}`.

## Returns and voids

`GET /pos/invoices/lookup?q=SM%2F26-27%2F000123` accepts an invoice number, customer name, phone, or internal ID. The `200` response is `{"invoices":[{"id":"sale-1","invoiceNumber":"SM/26-27/000123","status":"DELIVERED","total":10000,"items":[{"id":"line-1","qtyMilli":1000,"returnedQtyMilli":0,"netAtSale":10000,…}],…}]}`. The remaining quantity is the difference between sold and returned.

`POST /pos/returns` accepts either `invoiceNumber` or `orderId`, an open shift for the caller, and distinct sold line IDs. Example request.

```json
{
  "invoiceNumber": "SM/26-27/000123",
  "terminalId": "terminal-1",
  "shiftId": "shift-1",
  "lines": [{"orderItemId":"line-1","qtyMilli":1000,"damaged":false}],
  "refundMethod": "CASH",
  "reason": "Returned at the counter"
}
```

Returns require `pos.return`. The default window is 7 days from the sale time. `CASH` needs enough drawer cash. `UPI` posts a UPI outflow. `CREDIT` credits the party attached to the original invoice. Partial refunds are cumulative and use the stored discounted, rounded line amount. Damaged merchandise records a return and matching shrinkage, keeping sellable stock unchanged. Success returns `201 {"id":"return-1","invoiceNumber":"SR/26-27/000001","originalOrderId":"sale-1","type":"SALE_RETURN","paymentStatus":"REFUNDED","total":10000,"items":[{"originalLineId":"line-1","qtyMilli":1000,…}],"payments":[{"method":"CASH","amount":10000,"status":"REFUNDED",…}],…}`.

`POST /pos/sales/sale-1/void` accepts `{"reason":"Wrong invoice"}`. Requires `pos.void`, the sale's original shift still open, sufficient drawer cash for a cash reversal, and a sale without returns. Returns `200 {"id":"sale-1","invoiceNumber":"SM/26-27/000123","status":"CANCELLED","paymentStatus":"REFUNDED"}`. The invoice number and original entries are retained alongside the reversals.

## Cash movements and PINs

`POST /pos/cash-movements` creates a drawer entry. Example manager-approved payout.

```json
{
  "terminalId":"terminal-1",
  "shiftId":"shift-1",
  "type":"PETTY_PAYOUT",
  "amount":6000,
  "category":"tea",
  "paidTo":"Tea stall",
  "note":"Staff tea",
  "attachmentUrl":"https://example.com/receipt.jpg",
  "approverId":"manager-1",
  "pin":"123456"
}
```

The response is `201 {"id":"movement-1","type":"PETTY_PAYOUT","account":"CASH_DRAWER","direction":"OUT","amount":6000,"approvedById":"manager-1",…}`. `category`, `paidTo`, `note`, and `attachmentUrl` are optional. `PETTY_PAYOUT` requires `pos.petty_payout` and a manager or admin PIN over the store threshold, which defaults to 5000 paise. `CASH_IN` requires `pos.shift`. `EXPENSE`, `BANK_DEPOSIT`, and `OWNER_WITHDRAWAL` require `cashbook.expense`. A bank deposit posts both drawer OUT and bank IN. All drawer outflows are capped at expected drawer cash.

- `GET /pos/cash-movements?terminalId=terminal-1` returns `200 {"shiftId":"shift-1","expectedCash":10150,"entries":[…]}` for the current shift.
- `POST /pos/cash-movements/movement-1/reverse` accepts `{"terminalId":"terminal-1","shiftId":"shift-1","reason":"Payout returned"}`. Returns `201` with the compensating drawer entry and its `reversalOfId`. Cashiers may reverse their own entries within 5 minutes in the same open shift. Managers and admins can reverse in a later open shift in the same store. Each entry can be reversed once.
- `POST /staff/cashier-1/pin` accepts `{"pin":"1234"}` from an admin and returns `200 {"success":true}`. PINs are 4–6 digits. Changing a PIN resets its lockout.
- `POST /pos/pin/verify` accepts `{"userId":"cashier-1","pin":"1234"}` and returns `200 {"verified":true,"user":{"id":"cashier-1","name":"Cashier","role":"CASHIER"}}`. Five failures lock the staff PIN for 15 minutes. This endpoint verifies identity within an active staff session. Staff sessions continue to determine the cashier for POS transactions.

## Permission defaults

Admins have all permissions. Managers inherit all except `settings.*`. Cashiers inherit `pos.sale`, `pos.return`, `pos.shift`, `pos.credit_sale`, and `pos.petty_payout`. A permission in `User.permissions` grants it to staff. A `!`-prefixed permission revokes an inherited or explicit grant for managers and cashiers.
