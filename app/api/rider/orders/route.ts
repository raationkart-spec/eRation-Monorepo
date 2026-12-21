import { NextRequest, NextResponse } from "next/server";
import { requireRider } from "@/lib/fulfilment/riderAuth";
import { riderOrders } from "@/lib/fulfilment/rider";
import { fulfilmentError } from "@/lib/fulfilment/http";

export async function GET(request: NextRequest) {
  const check = await requireRider(request);
  if (check.response) return check.response;
  try {
    return NextResponse.json(await riderOrders(check.rider!.id));
  } catch (error) {
    return fulfilmentError(error);
  }
}
