import { postCash } from "@/lib/accounts/cashbook";
import { nextNumber } from "@/lib/docs/series";
import { computeLine } from "@/lib/billing/totals";
import { MILLI_PER_UNIT, withReceiptQuantities } from "@/lib/inventory/quantity";
import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { assertAuthorizedRoles } from "@/lib/authGuard";
import {
  deductInventoryAtomic,
  InsufficientStockError,
  InvalidSaleQuantityError,
  runWithTransactionRetry,
} from "@/lib/inventory/concurrency";
import { recordStockMovements } from "@/lib/inventory/ledger";
import { generateOrderNumber } from "@/lib/orderNumber";
import { formatReceipt } from "@/lib/pos/receiptFormatter";
import { rateLimit } from "@/lib/rateLimit";
import { posOrderSchema } from "@/lib/schemas/pos";

import { computePosRequestHash, getPosIdempotencyExpiry } from "@/lib/pos/idempotency";
import {
  validateIdempotencyKey,
  sanitizeCustomerName,
  sanitizeCustomerPhone,
  sanitizeReference,
  sanitizeNotes,
} from "@/lib/pos/payload";

export const maxDuration = 30;

export async function POST(request: NextRequest) {
  try {
    const authCheck = await assertAuthorizedRoles(["ADMIN", "MANAGER", "CASHIER"]);
    if (!authCheck.authorized) {
      return authCheck.response!;
    }

    // Rate-limit cashier checkouts: 180 checkouts / minute per cashier user ID (busy rush-hour support)
    const cashierId = authCheck.user!.id;
    if (!rateLimit(`pos-checkout:${cashierId}`, 180, 60 * 1000)) {
      return NextResponse.json(
        { error: "Too many checkout requests. Please slow down." },
        { status: 429 }
      );
    }

    const body = posOrderSchema.safeParse(await request.json().catch(() => null));
    if (!body.success) {
      return NextResponse.json({ error: body.error.issues[0].message }, { status: 400 });
    }
    const { idempotencyKey: bodyKey, items, payment, customer, notes } = body.data;

    const rawIdempotencyKey =
      request.headers.get("Idempotency-Key") ||
      request.headers.get("x-idempotency-key") ||
      bodyKey;

    const keyValidation = validateIdempotencyKey(rawIdempotencyKey);
    if (!keyValidation.valid) {
      return NextResponse.json(
        { error: keyValidation.error },
        { status: 400 }
      );
    }

    const cleanKey = keyValidation.cleanKey!;

    const { method } = payment;

    // Sanitize and bound payload fields consistently before hashing and DB persistence
    const cleanCustomerName = sanitizeCustomerName(customer?.name);
    const cleanCustomerPhone = sanitizeCustomerPhone(customer?.phone);
    const cleanReference = sanitizeReference(payment?.reference);
    const cleanNotes = sanitizeNotes(notes);

    let currentHash: string;
    try {
      currentHash = computePosRequestHash(
        items,
        { ...payment, reference: cleanReference || undefined },
        { name: cleanCustomerName, phone: cleanCustomerPhone },
        cleanNotes
      );
    } catch (hashErr: any) {
      return NextResponse.json(
        { error: hashErr.message || "Invalid item list in checkout payload" },
        { status: 400 }
      );
    }

    // ─── 2. Idempotency Check with Canonical Hash Validation ───
    const existingIdemp = await db.idempotencyKey.findUnique({
      where: { key: cleanKey },
    });

    if (existingIdemp) {
      // If same key is used with a DIFFERENT payload, return 409 Conflict
      if (existingIdemp.requestHash && existingIdemp.requestHash !== currentHash) {
        return NextResponse.json(
          {
            error:
              "Conflict: Idempotency-Key has already been used for a different order payload",
          },
          { status: 409 }
        );
      }

      if (existingIdemp.response) {
        return NextResponse.json(existingIdemp.response, {
          status: existingIdemp.statusCode || 200,
          headers: { "X-Idempotent-Replay": "true" },
        });
      }
    }

    const customerName = cleanCustomerName;
    const customerPhone = cleanCustomerPhone;

    // ─── 3. Atomic Interactive Transaction with Bounded Retry ───
    const executeCheckoutTransaction = async () => {
      return await db.$transaction(
        async (tx) => {
          // Double-check inside transaction in case a concurrent request just committed
          const innerExisting = await tx.idempotencyKey.findUnique({
            where: { key: cleanKey },
          });
          if (innerExisting) {
            if (innerExisting.requestHash && innerExisting.requestHash !== currentHash) {
              return {
                isConflict: true,
                statusCode: 409,
                data: {
                  error:
                    "Conflict: Idempotency-Key has already been used for a different order payload",
                },
              };
            }
            if (innerExisting.response) {
              return {
                isReplay: true,
                statusCode: innerExisting.statusCode || 200,
                data: innerExisting.response,
              };
            }
          }

          // Step A: Atomic inventory deduction with batch fetch & deterministic lock ordering
          const { products, aggregatedItems } = await deductInventoryAtomic(tx, items);

          // Step B: Calculate server-authoritative totals from catalog prices
          let subtotal = 0;
          const orderItemsData = [];

          for (const item of aggregatedItems) {
            const product = products.get(item.productId)!;
            const itemPrice = product.price;
            const itemMrp = product.mrp;
            const lineTotal = computeLine({ unitPrice: itemPrice, qtyMilli: item.qtyMilli }).gross;
            subtotal += lineTotal;

            orderItemsData.push({
              productId: product.id,
              name: product.name,
              unit: product.unit,
              emoji: product.emoji || "📦",
              price: itemPrice,
              mrp: itemMrp,
              quantity: Math.ceil(item.qtyMilli / MILLI_PER_UNIT),
              qtyMilli: item.qtyMilli,
              costAtSale: product.avgCost ?? product.costPrice,
              subtotal: lineTotal,
            });
          }

          // Step C: Server validates and computes payable amount (client cannot dictate total)
          const serverTotal = subtotal;
          let tenderedAmount: number = serverTotal;
          let changeDue = 0;
          let sanitizedReference: string | null = null;

          if (method === "CASH") {
            const tenderedRaw = payment.tendered;
            if (tenderedRaw === undefined || tenderedRaw < serverTotal) {
              throw new Error(
                `CASH payment requires tendered amount in paise >= order total (₹${(
                  serverTotal / 100
                ).toFixed(2)})`
              );
            }
            tenderedAmount = tenderedRaw;
            changeDue = tenderedAmount - serverTotal;
          } else {
            // UPI, CARD, OTHER: exact match
            tenderedAmount = serverTotal;
            changeDue = 0;
            sanitizedReference = cleanReference;
          }

          // Step D: Race-free sequential order number (Asia/Kolkata date, fails closed)
          const orderNumber = await generateOrderNumber(tx, "POS");
          const invoiceNumber = await nextNumber(tx, "POS");

          // Step E: Create Order record
          const newOrder = await tx.order.create({
            data: {
              orderNumber,
              invoiceNumber,
              cashierId,
              cashTendered: method === "CASH" ? tenderedAmount : null,
              changeGiven: method === "CASH" ? changeDue : null,
              channel: "POS",
              customerName,
              customerPhone,
              addressLine: "Counter Sale - In-Store POS, Siliguri, West Bengal - 734001",
              status: "DELIVERED",
              paymentMethod: method,
              paymentStatus: "COLLECTED",
              subtotal: serverTotal,
              deliveryFee: 0,
              platformFee: 0,
              discount: 0,
              total: serverTotal,
              notes: cleanNotes || "Counter checkout",
              deliveredAt: new Date(),
              items: {
                create: orderItemsData,
              },
              statusHistory: {
                create: [
                  {
                    status: "DELIVERED",
                    actorId: cashierId,
                    note: `Walk-in POS checkout completed by ${authCheck.user?.name || "cashier"}`,
                  },
                ],
              },
            },
            include: {
              items: true,
              statusHistory: { orderBy: { at: "asc" } },
            },
          });

          // Step E.5: Record immutable StockMovement audit rows for POS sale
          await recordStockMovements(
            tx,
            aggregatedItems.map((item) => {
              const product = products.get(item.productId)!;
              return {
                productId: item.productId,
                deltaMilli: -item.qtyMilli,
                storeId: product.storeId,
                beforeMilli: product.stockMilli,
                afterMilli: product.stockMilli - item.qtyMilli,
                type: "SALE_POS",
                referenceId: newOrder.id,
                reason: `POS sale ${orderNumber}`,
                actorId: cashierId,
              };
            })
          );

          // Step F: Create Payment record with typed tendered/change amounts
          const newPayment = await tx.payment.create({
            data: {
              orderId: newOrder.id,
              amount: serverTotal,
              tenderedAmount,
              changeAmount: changeDue,
              method,
              status: "COLLECTED",
              reference: sanitizedReference,
              notes: cleanNotes,
              recordedById: cashierId,
              paidAt: new Date(),
            },
          });

          if (serverTotal > 0 && (method === "CASH" || method === "UPI" || method === "CARD")) {
            await postCash(tx, {
              account: method === "CASH" ? "CASH_DRAWER" : "UPI",
              direction: "IN",
              type: "SALE",
              amount: serverTotal,
              ref: { type: "Order", id: newOrder.id },
              actorId: cashierId,
            });
          }

          // Step G: Format receipt data
          const receipt = formatReceipt({
            order: withReceiptQuantities(newOrder),
            payment: newPayment,
            cashierName: authCheck.user?.name || "Cashier",
            tendered: tenderedAmount,
            changeDue,
          });

          const responsePayload = {
            success: true,
            order: {
              id: newOrder.id,
              orderNumber: newOrder.orderNumber,
              invoiceNumber: newOrder.invoiceNumber,
              channel: newOrder.channel,
              status: newOrder.status,
              paymentMethod: newOrder.paymentMethod,
              paymentStatus: newOrder.paymentStatus,
              subtotal: newOrder.subtotal,
              total: newOrder.total,
              createdAt: newOrder.createdAt.toISOString(),
              customerName: newOrder.customerName,
              customerPhone: newOrder.customerPhone,
            },
            payment: {
              id: newPayment.id,
              amount: newPayment.amount,
              method: newPayment.method,
              tendered: tenderedAmount,
              changeDue,
              paidAt: newPayment.paidAt.toISOString(),
              reference: newPayment.reference,
            },
            receipt,
          };

          // Step H: Record idempotency key
          await tx.idempotencyKey.create({
            data: {
              key: cleanKey,
              channel: "POS",
              orderId: newOrder.id,
              requestHash: currentHash,
              response: responsePayload as any,
              statusCode: 201,
              expiresAt: getPosIdempotencyExpiry(),
            },
          });

          return { isReplay: false, statusCode: 201, data: responsePayload };
        },
        { timeout: 5000, maxWait: 2000 }
      );
    };

    let result;
    try {
      result = await runWithTransactionRetry(executeCheckoutTransaction);
    } catch (err: any) {
      // Handle concurrent first-use idempotency race condition explicitly
      // If another concurrent worker inserted the idempotency key first, Prisma throws P2002
      if (err.code === "P2002" || String(err.message || "").includes("Unique constraint failed")) {
        const maxWaitMs = 1500;
        const pollIntervalMs = 50;
        const start = Date.now();
        let winningIdemp = null;

        while (Date.now() - start < maxWaitMs) {
          winningIdemp = await db.idempotencyKey.findUnique({
            where: { key: cleanKey },
          });

          if (winningIdemp) {
            // Hash check must strictly happen before returning any winner response
            if (winningIdemp.requestHash && winningIdemp.requestHash !== currentHash) {
              return NextResponse.json(
                {
                  error:
                    "Conflict: Idempotency-Key has already been used for a different order payload",
                },
                { status: 409 }
              );
            }

            if (winningIdemp.response) {
              return NextResponse.json(winningIdemp.response, {
                status: winningIdemp.statusCode || 200,
                headers: { "X-Idempotent-Replay": "true" },
              });
            }
          }

          await new Promise((resolve) => setTimeout(resolve, pollIntervalMs));
        }

        // Bounded wait expired without a committed response
        if (winningIdemp?.requestHash && winningIdemp.requestHash !== currentHash) {
          return NextResponse.json(
            {
              error:
                "Conflict: Idempotency-Key has already been used for a different order payload",
            },
            { status: 409 }
          );
        }

        return NextResponse.json(
          {
            error:
              "A concurrent request with this Idempotency-Key is currently processing. Please retry shortly.",
          },
          { status: 503, headers: { "Retry-After": "1" } }
        );
      }
      throw err;
    }

    if (result.isConflict) {
      return NextResponse.json(result.data, { status: 409 });
    }

    if (result.isReplay) {
      return NextResponse.json(result.data, {
        status: result.statusCode,
        headers: { "X-Idempotent-Replay": "true" },
      });
    }

    return NextResponse.json(result.data, { status: 201 });
  } catch (error: any) {
    console.error("POST /api/admin/pos/orders error:", error);

    if (error instanceof InsufficientStockError) {
      return NextResponse.json(
        {
          error: error.message,
          productId: error.productId,
          available: error.available,
          requested: error.requested,
        },
        { status: 409 }
      );
    }

    if (error instanceof InvalidSaleQuantityError) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }

    const errMsg = String(error?.message || "");

    // User-safe business/validation errors: return 400 with user-safe message
    if (
      errMsg.includes("CASH payment requires") ||
      errMsg.includes("must contain at least one item") ||
      errMsg.includes("positive integer") ||
      errMsg.includes("Invalid product ID") ||
      errMsg.includes("is not available in our catalog") ||
      errMsg.includes("is currently inactive")
    ) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }

    // Infrastructure failures (DB timeout, connection pool exhaustion, serialization retry exhausted)
    const errCode = error?.code || error?.meta?.code;
    if (
      errCode === "P2024" || // Timed out fetching a connection from the pool
      errCode === "P2028" || // Transaction API error
      errCode === "P2034" || // Transaction conflict
      errMsg.includes("timed out") ||
      errMsg.includes("connection") ||
      errMsg.includes("Connection")
    ) {
      return NextResponse.json(
        { error: "Database service temporarily busy. Please retry shortly." },
        { status: 503, headers: { "Retry-After": "1" } }
      );
    }

    // All other unknown errors: sanitized 500 (never leak Prisma stack or internal errors)
    return NextResponse.json(
      { error: "Internal server error processing POS order" },
      { status: 500 }
    );
  }
}
