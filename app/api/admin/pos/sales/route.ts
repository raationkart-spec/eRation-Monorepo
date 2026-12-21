import type { NextRequest } from "next/server";
import { handleSale } from "@/lib/pos/saleRoute";

export const maxDuration = 30;

export function POST(request: NextRequest) {
  return handleSale(request, false);
}
