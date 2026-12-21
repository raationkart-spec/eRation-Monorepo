"use client";
import { use } from "react";
import { PurchaseEditor } from "@/components/admin/purchases/PurchaseEditor";

export default function PurchasePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  return <PurchaseEditor purchaseId={id} />;
}
