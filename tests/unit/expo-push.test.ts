import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { deleteManyMock, findManyMock } = vi.hoisted(() => ({
  deleteManyMock: vi.fn(),
  findManyMock: vi.fn(),
}));

vi.mock("@/lib/db", () => ({
  db: {
    deviceToken: {
      deleteMany: deleteManyMock,
      findMany: findManyMock,
    },
  },
}));

vi.mock("@/lib/logger", () => ({
  logger: {
    warn: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
  },
}));

import { sendExpoPush, sendOrderStatusPush } from "@/lib/push/expoPush";

describe("expoPush unit tests", () => {
  const originalFetch = globalThis.fetch;
  const originalToken = process.env.EXPO_ACCESS_TOKEN;

  beforeEach(() => {
    vi.clearAllMocks();
    delete process.env.EXPO_ACCESS_TOKEN;
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    if (originalToken !== undefined) {
      process.env.EXPO_ACCESS_TOKEN = originalToken;
    } else {
      delete process.env.EXPO_ACCESS_TOKEN;
    }
  });

  it("batches messages in chunks of 100 and removes DeviceNotRegistered tokens", async () => {
    process.env.EXPO_ACCESS_TOKEN = "test-expo-token";

    const fetchMock = vi.fn(async (_url: unknown, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as Array<{ to: string }>;
      const data = body.map((msg, idx) =>
        msg.to === "ExponentPushToken[dead-token]"
          ? { status: "error", details: { error: "DeviceNotRegistered" } }
          : { status: "ok", id: `ticket-${idx}` }
      );
      return new Response(JSON.stringify({ data }), { status: 200 });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const messages = Array.from({ length: 150 }, (_, i) => ({
      to: i === 5 ? "ExponentPushToken[dead-token]" : `ExponentPushToken[user-${i}]`,
      title: "Test",
      body: "Hello",
    }));

    const result = await sendExpoPush(messages);

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(JSON.parse(String(fetchMock.mock.calls[0][1]?.body))).toHaveLength(100);
    expect(JSON.parse(String(fetchMock.mock.calls[1][1]?.body))).toHaveLength(50);

    const headers = fetchMock.mock.calls[0][1]?.headers as Record<string, string>;
    expect(headers.Authorization).toBe("Bearer test-expo-token");

    expect(result.sent).toBe(149);
    expect(result.removedTokens).toEqual(["ExponentPushToken[dead-token]"]);
    expect(deleteManyMock).toHaveBeenCalledWith({
      where: { expoPushToken: { in: ["ExponentPushToken[dead-token]"] } },
    });
  });

  it("dispatches Hinglish order status push and never throws on network error", async () => {
    findManyMock.mockResolvedValue([{ expoPushToken: "ExponentPushToken[cust-1]" }]);
    const fetchMock = vi.fn(async (_url: unknown, _init?: RequestInit) => {
      throw new Error("Network down");
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    await expect(
      sendOrderStatusPush({
        orderId: "ord-123",
        orderNumber: "QC-101",
        userId: "user-1",
        status: "PACKED",
      })
    ).resolves.toBeUndefined();

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const payload = JSON.parse(String(fetchMock.mock.calls[0][1]?.body)) as Array<{
      to: string;
      body: string;
      channelId: string;
      data: { orderId: string; url: string };
    }>;
    expect(payload[0].to).toBe("ExponentPushToken[cust-1]");
    expect(payload[0].channelId).toBe("orders");
    expect(payload[0].body).toContain("pack ho gaya");
    expect(payload[0].data).toMatchObject({
      orderId: "ord-123",
      url: "/order-details/ord-123",
    });
  });
});
