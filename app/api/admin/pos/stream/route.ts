import { NextRequest } from "next/server";
import { db } from "@/lib/db";
import { posResponse } from "@/lib/pos/operations";
import { authenticatePosClient } from "@/lib/pos/terminals";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const POLL_MS = 5_000;
/** Close just before maxDuration; EventSource reconnects with Last-Event-ID so nothing is missed. */
const MAX_STREAM_MS = 55_000;

/** Server-sent events: stock deltas every 5s so online orders reflect at the POS counter. */
export async function GET(request: NextRequest) {
  const auth = await authenticatePosClient(request).catch(() => null);
  if (!auth) {
    return posResponse(async () => {
      await authenticatePosClient(request);
      throw new Error("unreachable");
    });
  }
  if (!auth.authorized) return auth.response;

  const raw = request.headers.get("last-event-id") || request.nextUrl.searchParams.get("since");
  const parsed = raw ? new Date(raw) : null;
  let cursor = parsed && !Number.isNaN(parsed.getTime()) ? parsed : new Date();
  const encoder = new TextEncoder();
  const startedAt = Date.now();
  const storeId = auth.storeId;

  const stream = new ReadableStream({
    async start(controller) {
      let closed = false;
      const close = () => {
        if (closed) return;
        closed = true;
        try { controller.close(); } catch { /* already closed */ }
      };
      request.signal.addEventListener("abort", close);
      const send = (chunk: string) => { if (!closed) controller.enqueue(encoder.encode(chunk)); };
      send("retry: 3000\n: connected\n\n");

      while (!closed && Date.now() - startedAt < MAX_STREAM_MS) {
        try {
          const products = await db.product.findMany({
            where: { storeId, isActive: true, updatedAt: { gt: cursor } },
            orderBy: { updatedAt: "asc" },
            take: 100,
            select: { id: true, stockMilli: true, updatedAt: true },
          });
          if (products.length > 0) {
            const last = products[products.length - 1].updatedAt;
            cursor = last;
            const payload = {
              serverTime: last.toISOString(),
              items: products.map((p) => ({
                productId: p.id,
                stockMilli: p.stockMilli,
                updatedAt: p.updatedAt,
              })),
            };
            send(`id: ${last.toISOString()}\nevent: stock\ndata: ${JSON.stringify(payload)}\n\n`);
          } else {
            send(": ping\n\n");
          }
        } catch {
          send(": poll-error\n\n");
        }
        await new Promise((r) => setTimeout(r, POLL_MS));
      }
      close();
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}
