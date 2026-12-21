import { NextRequest, NextResponse } from "next/server";
import { posVoidSchema } from "@/lib/schemas/pos";
import { parseBody, posEndpoint } from "@/lib/pos/operations";
import { voidSale } from "@/lib/pos/returnService";

export function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  return posEndpoint(async actor => {
    const { reason, approval } = await parseBody(request, posVoidSchema);
    return NextResponse.json(await voidSale(actor, (await params).id, reason, approval));
  });
}
