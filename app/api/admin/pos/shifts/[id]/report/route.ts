import { NextRequest, NextResponse } from "next/server";
import { posEndpoint, PosError } from "@/lib/pos/operations";
import { readShiftReport } from "@/lib/pos/shifts";

export function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  return posEndpoint(async actor => {
    const type = request.nextUrl.searchParams.get("type") ?? "X";
    if (type !== "X" && type !== "Z") throw new PosError(400, "Report type must be X or Z");
    return NextResponse.json(await readShiftReport(actor, (await params).id, type));
  });
}
