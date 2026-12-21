import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { PosError, posResponse } from "@/lib/pos/operations";
import { authenticateTerminal, reserveTerminalInvoiceBlock } from "@/lib/pos/terminals";

const blockRequestSchema = z.object({
  size: z.number().int().min(1).max(1000).default(200),
});

export function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  return posResponse(async () => {
    const { id } = await context.params;
    await authenticateTerminal(request, id);
    const raw = await request.text();
    let size = 200;
    if (raw.trim()) {
      let json: unknown;
      try {
        json = JSON.parse(raw);
      } catch {
        throw new PosError(400, "Invalid JSON body");
      }
      const parsed = blockRequestSchema.safeParse(json);
      if (!parsed.success) {
        throw new PosError(400, parsed.error.issues[0].message);
      }
      size = parsed.data.size;
    }
    const block = await reserveTerminalInvoiceBlock(id, size);
    return NextResponse.json(block, { status: 201 });
  });
}
