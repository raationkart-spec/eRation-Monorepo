import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { db } from "@/lib/db";
import { generateOrderNumber } from "@/lib/orderNumber";
import { computeCouponDiscount } from "@/lib/coupon";
import {
  deductInventoryAtomic,
  InsufficientStockError,
  runWithTransactionRetry,
} from "@/lib/inventory/concurrency";
import { recordStockMovements } from "@/lib/inventory/ledger";
import {
  computeOnlineOrderRequestHash,
  validateIdempotencyKey,
} from "@/lib/orders/idempotency";
import { verifyMobileToken } from "@/lib/auth/mobileToken";

export async function GET(request: NextRequest) {
  try {
    const session = await auth();
    const mobileAuth = verifyMobileToken(request.headers.get("authorization"));
    const sessionRole = (session?.user as any)?.role || mobileAuth?.role;
    const isDbAdmin = sessionRole === "ADMIN" || sessionRole === "MANAGER";
    const authenticatedUserId = session?.user?.id || mobileAuth?.sub || null;
    const { searchParams } = new URL(request.url);
    const emailParam = searchParams.get("email");
    const phoneParam = searchParams.get("phone");

    let whereClause: any = {};
    if (isDbAdmin) {
      whereClause = {};
    } else if (authenticatedUserId) {
      whereClause = { userId: authenticatedUserId };
    } else if (emailParam || phoneParam) {
      const orConditions: any[] = [];
      if (emailParam) {
        orConditions.push({ user: { email: { equals: emailParam.trim().toLowerCase(), mode: "insensitive" } } });
      }
      if (phoneParam) {
        orConditions.push({ customerPhone: { contains: phoneParam.trim().slice(-10) } });
      }
      whereClause = { OR: orConditions };
    } else {
      whereClause = { id: "none" };
    }

    const limit = Math.min(100, Math.max(1, Number(searchParams.get("limit")) || 50));
    const cursor = searchParams.get("cursor")?.trim() || undefined;

    const orders = await db.order.findMany({
      where: whereClause,
      include: {
        items: true,
        statusHistory: { orderBy: { at: "asc" } },
      },
      orderBy: { createdAt: "desc" },
      take: limit + 1,
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
    });

    const hasMore = orders.length > limit;
    const pageOrders = hasMore ? orders.slice(0, limit) : orders;
    const nextCursor = hasMore ? pageOrders[pageOrders.length - 1]?.id : null;

    return NextResponse.json({ orders: pageOrders, nextCursor, hasMore });
  } catch (error) {
    console.error("GET /api/orders error:", error);
    return NextResponse.json(
      { error: "Failed to fetch orders" },
      { status: 500 }
    );
  }
}

export async function POST(request: NextRequest) {
  try {
    const session = await auth();
    const body = await request.json();

    const {
      items,
      address,
      paymentMethod = "COD",
      customerName,
      customerPhone,
      customerEmail,
      notes,
      couponCode,
    } = body;
    const tokensToRedeem: number = Math.max(0, Number(body.tokensToRedeem) || 0);
    const normalizedPaymentMethod = String(paymentMethod || "COD").trim().toUpperCase();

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
      (typeof body.idempotencyKey === "string" ? body.idempotencyKey : null);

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

    // ── Resolve unified userId from session, Bearer JWT, email, or phone ─────
    const mobileAuth = verifyMobileToken(request.headers.get("authorization"));
    let resolvedUserId: string | null = session?.user?.id ?? mobileAuth?.sub ?? null;
    if (!resolvedUserId && customerEmail) {
      const cleanCustEmail = String(customerEmail).toLowerCase().trim();
      const dbUser = await db.user.findUnique({
        where: { email: cleanCustEmail },
        select: { id: true },
      });
      resolvedUserId = dbUser?.id ?? null;
    }
    if (!resolvedUserId && customerPhone) {
      const digitsOnly = String(customerPhone).replace(/\D/g, "");
      const phoneVariants = [
        `+91${digitsOnly.slice(-10)}`,
        digitsOnly.slice(-10),
        `+${digitsOnly}`,
      ];
      const dbUser = await db.user.findFirst({
        where: { phone: { in: phoneVariants } },
        select: { id: true },
      });
      resolvedUserId = dbUser?.id ?? null;
    }

    if (!items || !Array.isArray(items) || items.length === 0) {
      return NextResponse.json(
        { error: "Order must contain at least one item" },
        { status: 400 }
      );
    }

    if (items.length > 100) {
      return NextResponse.json(
        { error: "Order cannot exceed 100 cart lines" },
        { status: 400 }
      );
    }

    if (!address || !customerName || !customerPhone) {
      return NextResponse.json(
        { error: "Address and customer details are required" },
        { status: 400 }
      );
    }

    // Strict Backend Pincode Validation
    const dbPincodes = await db.serviceablePincode.findMany({
      select: { pincode: true },
    });
    const allowedPincodes = new Set(
      dbPincodes.length > 0
        ? dbPincodes.map((p) => p.pincode.trim())
        : ["734001", "734003", "734004", "734005", "734006", "734008"]
    );

    const userPincode = address.pincode ? String(address.pincode).trim() : "";
    if (!userPincode || !allowedPincodes.has(userPincode)) {
      return NextResponse.json(
        {
          error: `Delivery is not available to pincode "${userPincode}". We deliver only to serviceable Siliguri pincodes (${Array.from(allowedPincodes).join(", ")}).`,
        },
        { status: 400 }
      );
    }

    // Fetch store config for delivery fee calculation
    const config = await db.storeConfig.findUnique({
      where: { id: "default" },
    });
    const deliveryFeeRate = config?.deliveryFee ?? 2900;
    const freeThreshold = config?.freeDeliveryThreshold ?? 29900;
    const platformFee = config?.platformFee ?? 200;

    const customerChannel = body.channel === "ONLINE_MOBILE" ? "ONLINE_MOBILE" : "ONLINE_WEB";

    // Compute canonical SHA-256 hash when an Idempotency-Key is supplied
    let requestHash: string | null = null;
    if (validatedIdempotencyKey) {
      requestHash = computeOnlineOrderRequestHash({
        items: items.map((i: any) => ({
          productId: i.productId,
          quantity: i.quantity,
        })),
        customerPhone,
        pincode: userPincode,
        paymentMethod: normalizedPaymentMethod,
        channel: customerChannel,
        couponCode: couponCode ? String(couponCode) : null,
        tokensToRedeem,
      });

      // Fast pre-check for idempotent replay or payload conflict
      const existingKey = await db.idempotencyKey?.findUnique?.({
        where: { key: validatedIdempotencyKey },
      });
      if (existingKey) {
        if (existingKey.requestHash && existingKey.requestHash !== requestHash) {
          return NextResponse.json(
            { error: "Conflict: Idempotency-Key already used for a different order payload" },
            { status: 409 }
          );
        }
        if (existingKey.response) {
          return NextResponse.json(existingKey.response, {
            status: existingKey.statusCode || 200,
            headers: { "X-Idempotent-Replay": "true" },
          });
        }
      }
    }

    // Use interactive transaction for atomic stock check + order creation with retry on deadlock
    const executeOrderTransaction = async () => {
      return await db.$transaction(
        async (tx) => {
          // Lock idempotency key inside transaction when provided
          if (validatedIdempotencyKey && requestHash && (tx as any).idempotencyKey?.findUnique) {
            const innerExisting = await tx.idempotencyKey.findUnique({
              where: { key: validatedIdempotencyKey },
            });
            if (innerExisting) {
              if (innerExisting.requestHash && innerExisting.requestHash !== requestHash) {
                return {
                  isReplay: true,
                  statusCode: 409,
                  data: {
                    error: "Conflict: Idempotency-Key already used for a different order payload",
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
            } else if (typeof (tx as any).idempotencyKey?.create === "function") {
              await tx.idempotencyKey.create({
                data: {
                  key: validatedIdempotencyKey,
                  channel: customerChannel,
                  requestHash,
                  statusCode: 201,
                  expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
                },
              });
            }
          }

          // Deduct inventory atomically using shared inventory engine (batches fetch, normalizes items, sorts IDs)
          const inventoryResult = await deductInventoryAtomic(
            tx,
            items.map((i: any) => ({
              productId: i.productId,
              quantity: i.quantity,
            }))
          );

          let subtotal = 0;
          const orderItemsData = [];

          for (const item of inventoryResult.aggregatedItems) {
            const product = inventoryResult.products.get(item.productId)!;

            // Check if raw request item had an active flash deal
            const rawItem = items.find((i: any) => i.productId === item.productId);
            let itemPrice = product.price;
            if (rawItem?.dealId) {
              const deal = await tx.flashDeal.findUnique({ where: { id: rawItem.dealId } });
              const now = new Date();
              if (
                deal &&
                deal.productId === product.id &&
                deal.isActive &&
                deal.startsAt <= now &&
                deal.endsAt > now
              ) {
                itemPrice = deal.salePrice;
              }
            }

            const itemMrp = product.mrp;
            const itemSubtotal = itemPrice * item.quantity;
            subtotal += itemSubtotal;

            orderItemsData.push({
              productId: product.id,
              name: rawItem?.name || product.name,
              unit: rawItem?.unit || product.unit,
              emoji: rawItem?.emoji || product.emoji,
              price: itemPrice,
              mrp: itemMrp,
              quantity: item.quantity,
              subtotal: itemSubtotal,
            });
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
            await tx.coupon.update({
              where: { id: coupon.id },
              data: { usedCount: { increment: 1 } },
            });
          }

          // ── Token redemption ──────────────────────────────────────────────────
          let tokenDiscount = 0;
          let actualTokensRedeemed = 0;
          if (tokensToRedeem >= 100 && resolvedUserId) {
            const dbUser = await tx.user.findUnique({
              where: { id: resolvedUserId },
              select: { tokenBalance: true },
            });
            const userTokens = dbUser?.tokenBalance ?? 0;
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
            },
          });

          // ── Record immutable StockMovement audit rows ────────────────────────
          await recordStockMovements(
            tx,
            inventoryResult.aggregatedItems.map((item) => {
              const product = inventoryResult.products.get(item.productId)!;
              return {
                productId: item.productId,
                delta: -item.quantity,
                beforeQty: product.stockQty,
                afterQty: product.stockQty - item.quantity,
                type: "SALE_ONLINE",
                referenceId: newOrder.id,
                reason: `Online order ${orderNumber} (${customerChannel})`,
                actorId: resolvedUserId,
              };
            })
          );

          // ── Deduct redeemed tokens atomically ───────────────────────────────
          if (actualTokensRedeemed > 0 && resolvedUserId) {
            await tx.user.update({
              where: { id: resolvedUserId },
              data: { tokenBalance: { decrement: actualTokensRedeemed } },
            });
          }

          // ── Award earned tokens atomically ───────────────────────────────────
          if (tokensEarned > 0 && resolvedUserId) {
            await tx.user.update({
              where: { id: resolvedUserId },
              data: { tokenBalance: { increment: tokensEarned } },
            });
          }

          const responsePayload = { order: newOrder, tokensEarned: newOrder.tokensEarned };

          if (validatedIdempotencyKey && typeof (tx as any).idempotencyKey?.update === "function") {
            await tx.idempotencyKey.update({
              where: { key: validatedIdempotencyKey },
              data: {
                orderId: newOrder.id,
                response: responsePayload as any,
                statusCode: 201,
              },
            });
          }

          return {
            isReplay: false,
            statusCode: 201,
            data: responsePayload,
          };
        },
        { timeout: 10000, maxWait: 3000 }
      );
    };

    let txResult: { isReplay: boolean; statusCode: number; data: any };
    try {
      txResult = await runWithTransactionRetry(executeOrderTransaction);
    } catch (txErr: any) {
      // Handle concurrent P2002 race on the same Idempotency-Key
      if (validatedIdempotencyKey && requestHash && txErr?.code === "P2002") {
        for (let attempt = 0; attempt < 10; attempt++) {
          const raceExisting = await db.idempotencyKey?.findUnique?.({
            where: { key: validatedIdempotencyKey },
          });
          if (raceExisting) {
            if (raceExisting.requestHash && raceExisting.requestHash !== requestHash) {
              return NextResponse.json(
                { error: "Conflict: Idempotency-Key already used for a different order payload" },
                { status: 409 }
              );
            }
            if (raceExisting.response) {
              return NextResponse.json(raceExisting.response, {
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
    console.error("POST /api/orders error:", error);

    if (error instanceof InsufficientStockError) {
      return NextResponse.json(
        { error: error.message, productId: error.productId, available: error.available },
        { status: 409 }
      );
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
