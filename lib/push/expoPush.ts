import { db } from "@/lib/db";
import { logger } from "@/lib/logger";

const EXPO_PUSH_URL = "https://exp.host/--/api/v2/push/send";
const EXPO_BATCH_SIZE = 100;

export interface ExpoPushMessage {
  to: string;
  title: string;
  body: string;
  data?: Record<string, unknown>;
  sound?: "default" | null;
  channelId?: string;
}

interface ExpoPushTicket {
  status: "ok" | "error";
  id?: string;
  message?: string;
  details?: {
    error?: string;
  };
}

export function isValidExpoPushToken(token: unknown): token is string {
  if (typeof token !== "string") return false;
  const trimmed = token.trim();
  if (trimmed.length === 0 || trimmed.length > 255) return false;
  return trimmed.startsWith("ExponentPushToken[") || trimmed.startsWith("ExpoPushToken[");
}

/**
 * Sends push notifications via the Expo Push API in batches of 100.
 * Automatically removes tokens that return `DeviceNotRegistered`.
 */
export async function sendExpoPush(messages: ExpoPushMessage[]): Promise<{
  sent: number;
  removedTokens: string[];
}> {
  const validMessages = messages.filter((m) => isValidExpoPushToken(m.to));
  if (validMessages.length === 0) {
    return { sent: 0, removedTokens: [] };
  }

  const headers: Record<string, string> = {
    Accept: "application/json",
    "Accept-Encoding": "gzip, deflate",
    "Content-Type": "application/json",
  };

  const accessToken = process.env.EXPO_ACCESS_TOKEN?.trim();
  if (accessToken) {
    headers["Authorization"] = `Bearer ${accessToken}`;
  }

  const invalidTokens: string[] = [];
  let sentCount = 0;

  for (let i = 0; i < validMessages.length; i += EXPO_BATCH_SIZE) {
    const batch = validMessages.slice(i, i + EXPO_BATCH_SIZE);
    try {
      const res = await fetch(EXPO_PUSH_URL, {
        method: "POST",
        headers,
        body: JSON.stringify(batch),
      });

      if (!res.ok) {
        const text = await res.text().catch(() => "");
        logger.warn({ status: res.status, body: text }, "Expo push API returned non-OK status");
        continue;
      }

      const json = (await res.json().catch(() => null)) as { data?: ExpoPushTicket[] } | null;
      const tickets = Array.isArray(json?.data) ? json.data : [];

      for (let j = 0; j < tickets.length; j++) {
        const ticket = tickets[j];
        const token = batch[j]?.to;
        if (ticket?.status === "ok") {
          sentCount++;
        } else if (ticket?.status === "error") {
          if (ticket.details?.error === "DeviceNotRegistered" && token) {
            invalidTokens.push(token);
          } else {
            logger.warn(
              { error: ticket.details?.error, message: ticket.message },
              "Expo push ticket error"
            );
          }
        }
      }
    } catch (err) {
      logger.error({ err }, "Failed to send Expo push batch");
    }
  }

  if (invalidTokens.length > 0) {
    try {
      await db.deviceToken.deleteMany({
        where: { expoPushToken: { in: invalidTokens } },
      });
    } catch (err) {
      logger.error({ err, count: invalidTokens.length }, "Failed to delete unregistered device tokens");
    }
  }

  return { sent: sentCount, removedTokens: invalidTokens };
}

const STATUS_COPY: Record<string, { title: string; body: (orderNumber: string) => string }> = {
  CONFIRMED: {
    title: "Order Confirm Ho Gaya! ✅",
    body: (n) => `Aapka order #${n} confirm ho gaya hai. Hum jaldi pack kar rahe hain!`,
  },
  PACKED: {
    title: "Aapka Order Pack Ho Gaya! 📦",
    body: (n) => `Aapka order #${n} pack ho gaya! 🛵 Jaldi pahunchega`,
  },
  OUT_FOR_DELIVERY: {
    title: "Order Nikal Chuka Hai! 🛵",
    body: (n) => `Aapka order #${n} delivery ke liye nikal gaya hai!`,
  },
  DELIVERED: {
    title: "Order Deliver Ho Gaya! 🎉",
    body: (n) => `Aapka order #${n} deliver ho gaya hai. Semart se shopping ke liye shukriya!`,
  },
  CANCELLED: {
    title: "Order Cancel Ho Gaya ❌",
    body: (n) => `Aapka order #${n} cancel ho gaya hai.`,
  },
};

/**
 * Dispatches a status-update push notification to all registered devices of the order's user.
 * Designed to be called fire-and-forget after DB commit; never throws.
 */
export async function sendOrderStatusPush(params: {
  orderId: string;
  orderNumber: string;
  userId: string | null | undefined;
  status: string;
}): Promise<void> {
  try {
    if (!params.userId) return;
    const copy = STATUS_COPY[params.status];
    if (!copy) return;

    const tokens = await db.deviceToken.findMany({
      where: { userId: params.userId },
      select: { expoPushToken: true },
    });

    if (tokens.length === 0) return;

    const messages: ExpoPushMessage[] = tokens.map((t) => ({
      to: t.expoPushToken,
      title: copy.title,
      body: copy.body(params.orderNumber),
      sound: "default",
      channelId: "orders",
      data: {
        orderId: params.orderId,
        orderNumber: params.orderNumber,
        status: params.status,
        url: `/order-details/${params.orderId}`,
      },
    }));

    await sendExpoPush(messages);
  } catch (err) {
    logger.error({ err, orderId: params.orderId, status: params.status }, "sendOrderStatusPush failed");
  }
}
