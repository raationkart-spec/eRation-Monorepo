import { NextRequest, NextResponse } from "next/server";
import { requireRider } from "@/lib/fulfilment/riderAuth";
import { markDelivered } from "@/lib/fulfilment/rider";
import { deliverBody, fulfilmentError } from "@/lib/fulfilment/http";

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const check = await requireRider(request);
  if (check.response) return check.response;
  try {
    const { id } = await params;
    const body = deliverBody.parse(await request.json());
    const result = await markDelivered(id, check.rider!.id, body);
    return NextResponse.json({ assignment: result.assignment, alreadyDelivered: result.alreadyDelivered });
  } catch (error) {
    return fulfilmentError(error);
  }
}
