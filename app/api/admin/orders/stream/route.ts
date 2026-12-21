import { NextRequest } from "next/server";
import { assertAuthorizedRoles } from "@/lib/authGuard";
import { db } from "@/lib/db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const POLL_MS = 5_000;
/** Close just before maxDuration; EventSource reconnects with Last-Event-ID so nothing is missed. */
const MAX_STREAM_MS = 55_000;

/** Server-sent events: one `order` event per new ONLINE order (app/web) since the client's cursor. */
export async function GET(request: NextRequest) {
  const authCheck = await assertAuthorizedRoles(["ADMIN", "MANAGER", "CASHIER"]);
  if (!authCheck.authorized) return authCheck.response!;

  const raw = request.headers.get("last-event-id") || request.nextUrl.searchParams.get("since");
  const parsed = raw ? new Date(raw) : null;
  let cursor = parsed && !Number.isNaN(parsed.getTime()) ? parsed : new Date();
  const seen = new Set<string>();
  const encoder = new TextEncoder();
  const startedAt = Date.now();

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
          const orders = await db.order.findMany({
            where: { channel: { in: ["ONLINE_WEB", "ONLINE_MOBILE"] }, type: "SALE", createdAt: { gt: cursor } },
            orderBy: { createdAt: "asc" },
            take: 20,
            select: { id: true, orderNumber: true, customerName: true, total: true, createdAt: true, channel: true, items: { select: { id: true } } },
          });
          for (const o of orders) {
            if (seen.has(o.id)) continue;
            seen.add(o.id);
            cursor = o.createdAt;
            send(`id: ${o.createdAt.toISOString()}\nevent: order\ndata: ${JSON.stringify({
              id: o.id, orderNumber: o.orderNumber, customerName: o.customerName, total: o.total,
              channel: o.channel, itemCount: o.items.length, createdAt: o.createdAt,
            })}\n\n`);
          }
          if (seen.size > 500) seen.clear();
          send(": ping\n\n");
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
