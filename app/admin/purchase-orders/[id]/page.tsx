"use client";
import { use } from "react";
import { PurchaseOrderEditor } from "@/components/admin/purchases/PurchaseOrderEditor";

export default function PurchaseOrderPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  return <PurchaseOrderEditor poId={id} />;
}
