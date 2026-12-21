import { computeLine } from "@/lib/billing/totals";
import { MILLI_PER_UNIT } from "@/lib/inventory/quantity";
import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { generateOrderNumber } from "@/lib/orderNumber";
import { computeCouponDiscount, redeemCouponAtomic } from "@/lib/coupon";
import { getClientIp, rateLimitAsync } from "@/lib/rateLimit";
import { logger, requestLogger } from "@/lib/logger";
import { formatMoney } from "@/lib/format";
import { createOrderSchema, normalizePaymentMethod } from "@/lib/schemas/order";
import { generateOrderAccessToken, resolveRequester } from "@/lib/orders/access";
import {
  deductInventoryAtomic,
  InsufficientStockError,
  InvalidSaleQuantityError,
  runWithTransactionRetry,
} from "@/lib/inventory/concurrency";
import { recordStockMovements } from "@/lib/inventory/ledger";
import {
  computeOnlineOrderRequestHash,
  validateIdempotencyKey,
} from "@/lib/orders/idempotency";
import {
  bookDeliverySlotAtomic,
  DeliverySlotFullError,
  DeliverySlotUnavailableError,
} from "@/lib/deliverySlots";

export const maxDuration = 30;

class OrderGuardError extends Error {
  constructor(message: string, public status: number) {
    super(message);
  }
}

function sanitizeIdempotentReplay(response: any) {
  if (!response || typeof response !== "object" || !response.order) return response;
  if ("accessToken" in response.order) {
    const { accessToken: _t, ...orderWithoutToken } = response.order;
    return { ...response, order: orderWithoutToken };
  }
  return response;
}

export async function GET(request: NextRequest) {
  try {
    const requester = await resolveRequester(request);
    if (!requester) {
      // App v1.0.x listed orders by ?email=/?phone= without a token. That lookup leaked PII and
      // stays closed; tell old clients to update instead of returning a bare auth error.
      return NextResponse.json(
        { error: "Please update the Semart app to see your orders", updateRequired: true },
        { status: 401 },
      );
    }
    const { searchParams } = new URL(request.url);

    const whereClause = requester.isStaff ? {} : { userId: requester.id };

    const limit = Math.min(100, Math.max(1, Number(searchParams.get("limit")) || 50));
    const cursor = searchParams.get("cursor")?.trim() || undefined;

    const orders = await db.order.findMany({
      where: whereClause,
      include: {
        items: true,
        statusHistory: { orderBy: { at: "asc" } },
        deliverySlot: { select: { id: true, date: true, startTime: true, endTime: true } },
      },
      orderBy: { createdAt: "desc" },
      take: limit + 1,
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
    });

    const hasMore = orders.length > limit;
    const pageOrders = (hasMore ? orders.slice(0, limit) : orders).map(
      ({ accessToken: _t, ...rest }: any) => rest
    );
    const nextCursor = hasMore ? pageOrders[pageOrders.length - 1]?.id : null;

    return NextResponse.json({ orders: pageOrders, nextCursor, hasMore });
  } catch (error) {
    logger.error({ err: error }, "GET /api/orders error");
    return NextResponse.json(
      { error: "Failed to fetch orders" },
      { status: 500 }
    );
  }
}

export async function POST(request: NextRequest) {
  const log = requestLogger(request, "POST /api/orders");
  try {
    if (!(await rateLimitAsync(`order-create:${getClientIp(request)}`, 20, 60 * 1000))) {
      return NextResponse.json({ error: "Too many requests. Please try again later." }, { status: 429 });
    }
    const body = await request.json().catch(() => null);
    if (!body || typeof body !== "object") {
      return NextResponse.json({ error: "Invalid request body" }, { status: 400 });
    }

    const parsed = createOrderSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Invalid order payload" },
        { status: 400 }
      );
    }
    const {
      items,
      address,
      customerName,
      customerPhone,
      notes,
      couponCode,
      slotId: rawSlotId,
    } = parsed.data;
    const slotId = rawSlotId ? rawSlotId.trim() || null : null;
    const tokensToRedeem: number = Math.max(0, Math.floor(parsed.data.tokensToRedeem || 0));
    const normalizedPaymentMethod = normalizePaymentMethod(parsed.data.paymentMethod);
    const paymentMethod = normalizedPaymentMethod ?? "COD";

    if (normalizedPaymentMethod !== "COD") {
      return NextResponse.json(
        { error: "Only Cash on Delivery (COD) is currently accepted for online orders." },
        { status: 400 }
      );
    }

    // Optional Idempotency-Key (header or body) for zero-duplicate online checkout
    const rawIdempotencyKey =
      request.headers.get("Idempotency-Key") ||
      request.headers.get("idempotency-key") ||
      (parsed.data.idempotencyKey ?? null);

    let validatedIdempotencyKey: string | null = null;
    if (rawIdempotencyKey !== null && rawIdempotencyKey !== "") {
      const keyCheck = validateIdempotencyKey(rawIdempotencyKey);
      if (!keyCheck.valid) {
        return NextResponse.json(
          { error: keyCheck.error || "Invalid Idempotency-Key format" },
          { status: 400 }
        );
      }
      validatedIdempotencyKey = keyCheck.cleanKey!;
    }

    const userPincode = address.pincode;
    const customerChannel = parsed.data.channel === "ONLINE_MOBILE" ? "ONLINE_MOBILE" : "ONLINE_WEB";

    let requestHash: string | null = null;
    if (validatedIdempotencyKey) {
      requestHash = computeOnlineOrderRequestHash({
        items: items.map((i) => ({
          productId: i.productId,
          quantity: i.quantity,
          qtyMilli: i.qtyMilli,
        })),
        customerPhone,
        pincode: userPincode,
        paymentMethod: normalizedPaymentMethod,
        channel: customerChannel,
        couponCode: couponCode ? String(couponCode) : null,
        tokensToRedeem,
        slotId,
      });
    }

    // Authenticated owner only. Guest orders are never attached to an existing
    // user by matching email/phone (that allowed account takeover of order history).
    const requester = await resolveRequester(request);
    const resolvedUserId: string | null = requester?.id ?? null;
    const guestAccessToken = resolvedUserId ? null : generateOrderAccessToken();
    const scopedIdempotencyKey = validatedIdempotencyKey
      ? resolvedUserId
        ? `online:user:${resolvedUserId}:${validatedIdempotencyKey}`
        : `online:guest:${validatedIdempotencyKey}`
      : null;

    const [dbPincodes, config, existingKey] = await Promise.all([
      db.serviceablePincode.findMany({ select: { pincode: true } }),
      db.storeConfig.findUnique({ where: { id: "default" } }),
      scopedIdempotencyKey
        ? db.idempotencyKey?.findUnique?.({ where: { key: scopedIdempotencyKey } }) ?? Promise.resolve(null)
        : Promise.resolve(null),
    ]);

    if (config && config.isStoreOpen === false) {
      return NextResponse.json(
        { error: "The store is currently closed and not accepting orders." },
        { status: 503 }
      );
    }

    const allowedPincodes = new Set(
      dbPincodes.length > 0
        ? dbPincodes.map((p) => p.pincode.trim())
        : ["734001", "734003", "734004", "734005", "734006", "734008"]
    );

    if (!userPincode || !allowedPincodes.has(userPincode)) {
      return NextResponse.json(
        {
          error: `Delivery is not available to pincode "${userPincode}". We deliver only to serviceable Siliguri pincodes (${Array.from(allowedPincodes).join(", ")}).`,
        },
        { status: 400 }
      );
    }

    const deliveryFeeRate = config?.deliveryFee ?? 2900;
    const freeThreshold = config?.freeDeliveryThreshold ?? 29900;
    const platformFee = config?.platformFee ?? 200;

    if (existingKey) {
      if (existingKey.requestHash && existingKey.requestHash !== requestHash) {
        return NextResponse.json(
          { error: "Conflict: Idempotency-Key already used for a different order payload" },
          { status: 409 }
        );
      }
      if (existingKey.response) {
        const replayPayload = sanitizeIdempotentReplay(existingKey.response);
        return NextResponse.json(replayPayload, {
          status: existingKey.statusCode || 200,
          headers: { "X-Idempotent-Replay": "true" },
        });
      }
    }

    // Use interactive transaction for atomic stock check + order creation with retry on deadlock
    const executeOrderTransaction = async () => {
      return await db.$transaction(
        async (tx) => {
          // Reserve idempotency key inside transaction (concurrent duplicates hit P2002 race handler)
          if (scopedIdempotencyKey && requestHash && typeof (tx as any).idempotencyKey?.create === "function") {
            await tx.idempotencyKey.create({
              data: {
                key: scopedIdempotencyKey,
                channel: customerChannel,
                requestHash,
                statusCode: 201,
                expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
              },
            });
          }

          // Book delivery slot atomically inside the order transaction if requested
          if (slotId) {
            await bookDeliverySlotAtomic(tx, slotId);
          }

          // Deduct inventory atomically using shared inventory engine (batches fetch, normalizes items, sorts IDs)
          const inventoryResult = await deductInventoryAtomic(
            tx,
            items.map((i) => ({
              productId: i.productId,
              quantity: i.quantity,
              qtyMilli: i.qtyMilli,
            }))
          );

          let subtotal = 0;
          const orderItemsData = [];

          for (const item of inventoryResult.aggregatedItems) {
            const product = inventoryResult.products.get(item.productId)!;

            // Check if raw request item had an active flash deal
            const rawItem = items.find((i) => i.productId === item.productId);
            let itemPrice = product.price;
            if (rawItem?.dealId) {
              const deal = await tx.flashDeal.findUnique({ where: { id: rawItem.dealId } });
              const now = new Date();
              if (
                deal &&
                deal.productId === product.id &&
                deal.isActive &&
                deal.salePrice <= product.mrp &&
                deal.startsAt <= now &&
                deal.endsAt > now
              ) {
                itemPrice = deal.salePrice;
              }
            }

            const itemMrp = product.mrp;
            const itemSubtotal = computeLine({ unitPrice: itemPrice, qtyMilli: item.qtyMilli }).gross;
            subtotal += itemSubtotal;

            orderItemsData.push({
              productId: product.id,
              name: product.name,
              unit: product.unit,
              emoji: product.emoji ?? "🛒",
              price: itemPrice,
              mrp: itemMrp,
              quantity: Math.ceil(item.qtyMilli / MILLI_PER_UNIT),
              qtyMilli: item.qtyMilli,
              costAtSale: product.avgCost ?? product.costPrice,
              subtotal: itemSubtotal,
            });
          }

          const minOrderValue = config?.minOrderValue ?? 0;
          if (subtotal < minOrderValue) {
            throw new OrderGuardError(
              `Minimum order value is ${formatMoney(minOrderValue)}`,
              400
            );
          }

          const deliveryFee = subtotal >= freeThreshold ? 0 : deliveryFeeRate;

          let discount = 0;
          let appliedCouponCode: string | null = null;
          if (couponCode) {
            const coupon = await tx.coupon.findUnique({
              where: { code: String(couponCode).trim().toUpperCase() },
            });
            if (!coupon) {
              throw new Error("Invalid coupon code");
            }
            const result = computeCouponDiscount(coupon, subtotal);
            if ("error" in result) {
              throw new Error(result.error);
            }
            discount = result.discount;
            appliedCouponCode = coupon.code;
            if (!(await redeemCouponAtomic(tx, coupon))) {
              throw new OrderGuardError("This coupon has reached its usage limit", 400);
            }
          }

          // ── Token redemption ──────────────────────────────────────────────────
          let tokenDiscount = 0;
          let actualTokensRedeemed = 0;
          if (tokensToRedeem >= 100 && resolvedUserId) {
            const [lockedUser] = await tx.$queryRaw<{ tokenBalance: number }[]>`
              SELECT "tokenBalance" FROM "User" WHERE "id" = ${resolvedUserId} FOR UPDATE
            `;
            const userTokens = lockedUser?.tokenBalance ?? 0;
            // Redeem only whole 100-token blocks, capped to what user actually has
            const redeemableBlocks = Math.floor(Math.min(tokensToRedeem, userTokens) / 100);
            actualTokensRedeemed = redeemableBlocks * 100;
            tokenDiscount = redeemableBlocks * 2500; // 100 tokens = ₹25 = 2500 paise
          }

          const total = Math.max(0, subtotal + deliveryFee + platformFee - discount - tokenDiscount);

          // ── Tokens earned on this order (10% of subtotal: 1 coin per ₹10 = floor(subtotal / 1000)) ──
          const tokensEarned = Math.floor(subtotal / 1000);

          const orderNumber = await generateOrderNumber(tx, "QC");

          const addressLine = `${address.line1}${
            address.line2 ? ", " + address.line2 : ""
          }, ${address.city}, ${address.state} - ${userPincode}`;

          const newOrder = await tx.order.create({
            data: {
              orderNumber,
              channel: customerChannel,
              userId: resolvedUserId,
              customerName,
              customerPhone,
              addressLine,
              status: "PLACED",
              paymentMethod,
              paymentStatus: paymentMethod === "COD" ? "PENDING" : "COLLECTED",
              subtotal,
              deliveryFee,
              platformFee,
              discount,
              couponCode: appliedCouponCode,
              tokenDiscount,
              tokensEarned,
              tokensRedeemed: actualTokensRedeemed,
              total,
              notes,
              accessToken: guestAccessToken,
              deliverySlotId: slotId,
              items: {
                create: orderItemsData,
              },
              statusHistory: {
                create: [
                  {
                    status: "PLACED",
                    note: "Order placed successfully",
                  },
                ],
              },
            },
            include: {
              items: true,
              statusHistory: { orderBy: { at: "asc" } },
              deliverySlot: { select: { id: true, date: true, startTime: true, endTime: true } },
            },
          });

          // accessToken is returned once at creation so guests can view/cancel later.
          const responsePayload = { order: newOrder, tokensEarned: newOrder.tokensEarned };
          const netTokenDelta = tokensEarned - actualTokensRedeemed;

          // Parallelize independent post-order writes inside the transaction
          await Promise.all([
            recordStockMovements(
              tx,
              inventoryResult.aggregatedItems.map((item) => {
                const product = inventoryResult.products.get(item.productId)!;
                return {
                  productId: item.productId,
                  deltaMilli: -item.qtyMilli,
                  storeId: product.storeId,
                  beforeMilli: product.stockMilli,
                  afterMilli: product.stockMilli - item.qtyMilli,
                  type: "SALE_ONLINE",
                  referenceId: newOrder.id,
                  reason: `Online order ${orderNumber} (${customerChannel})`,
                  actorId: resolvedUserId,
                };
              })
            ),
            actualTokensRedeemed > 0 && resolvedUserId
              ? tx.user
                  .updateMany({
                    where: { id: resolvedUserId, tokenBalance: { gte: actualTokensRedeemed } },
                    data: { tokenBalance: { increment: netTokenDelta } },
                  })
                  .then((res) => {
                    if (res.count === 0) {
                      throw new OrderGuardError("Insufficient loyalty token balance", 409);
                    }
                  })
              : tokensEarned > 0 && resolvedUserId
                ? tx.user.update({
                    where: { id: resolvedUserId },
                    data: { tokenBalance: { increment: tokensEarned } },
                  })
                : Promise.resolve(),
            scopedIdempotencyKey && typeof (tx as any).idempotencyKey?.update === "function"
              ? tx.idempotencyKey.update({
                  where: { key: scopedIdempotencyKey },
                  data: {
                    orderId: newOrder.id,
                    response: responsePayload as any,
                    statusCode: 201,
                  },
                })
              : Promise.resolve(),
          ]);

          return {
            isReplay: false,
            statusCode: 201,
            data: responsePayload,
          };
        },
        { timeout: 15000, maxWait: 5000 }
      );
    };

    let txResult: { isReplay: boolean; statusCode: number; data: any };
    try {
      txResult = await runWithTransactionRetry(executeOrderTransaction);
    } catch (txErr: any) {
      // Handle concurrent P2002 race on the same Idempotency-Key
      if (scopedIdempotencyKey && requestHash && txErr?.code === "P2002") {
        for (let attempt = 0; attempt < 10; attempt++) {
          const raceExisting = await db.idempotencyKey?.findUnique?.({
            where: { key: scopedIdempotencyKey },
          });
          if (raceExisting) {
            if (raceExisting.requestHash && raceExisting.requestHash !== requestHash) {
              return NextResponse.json(
                { error: "Conflict: Idempotency-Key already used for a different order payload" },
                { status: 409 }
              );
            }
            if (raceExisting.response) {
              const replayPayload = sanitizeIdempotentReplay(raceExisting.response);
              return NextResponse.json(replayPayload, {
                status: raceExisting.statusCode || 200,
                headers: { "X-Idempotent-Replay": "true" },
              });
            }
          }
          await new Promise((r) => setTimeout(r, 150));
        }
        return NextResponse.json(
          { error: "Order is already being processed. Please check your orders shortly." },
          { status: 503, headers: { "Retry-After": "1" } }
        );
      }
      throw txErr;
    }

    return NextResponse.json(txResult.data, {
      status: txResult.statusCode,
      headers: txResult.isReplay ? { "X-Idempotent-Replay": "true" } : undefined,
    });
  } catch (error: any) {
    log.error({ err: error }, "POST /api/orders error");

    if (error instanceof OrderGuardError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }

    if (error instanceof InsufficientStockError) {
      return NextResponse.json(
        { error: error.message, productId: error.productId, available: error.available },
        { status: 409 }
      );
    }

    if (error instanceof DeliverySlotFullError || error instanceof DeliverySlotUnavailableError) {
      return NextResponse.json({ error: error.message }, { status: 409 });
    }

    if (error instanceof InvalidSaleQuantityError) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }

    const errMsg = String(error?.message || "");

    // User-safe business/validation errors: return 400 with safe error message
    if (
      errMsg.includes("must contain at least one item") ||
      errMsg.includes("cannot exceed") ||
      errMsg.includes("exceeds maximum") ||
      errMsg.includes("positive integer") ||
      errMsg.includes("Invalid product ID") ||
      errMsg.includes("is not available in our catalog") ||
      errMsg.includes("is currently inactive") ||
      errMsg.includes("Delivery address is required") ||
      errMsg.includes("Customer name is required") ||
      errMsg.includes("Phone number is required") ||
      errMsg.includes("Invalid phone number") ||
      errMsg.includes("coupon") ||
      errMsg.includes("Coupon") ||
      errMsg.includes("token")
    ) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }

    // Infrastructure failures: return 503 Service Unavailable
    const errCode = error?.code || error?.meta?.code;
    if (
      errCode === "P2024" ||
      errCode === "P2028" ||
      errCode === "P2034" ||
      errMsg.includes("timed out") ||
      errMsg.includes("connection") ||
      errMsg.includes("Connection")
    ) {
      return NextResponse.json(
        { error: "Database service temporarily busy. Please retry shortly." },
        { status: 503, headers: { "Retry-After": "1" } }
      );
    }

    // Unknown internal errors: return sanitized 500
    return NextResponse.json(
      { error: "Failed to create order" },
      { status: 500 }
    );
  }
}
