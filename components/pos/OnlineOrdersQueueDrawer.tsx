"use client";

import { useState } from "react";
import { X, Printer, CheckCircle2, XCircle, Smartphone, Clock, Package } from "lucide-react";
import { formatMoney } from "@/lib/format";
import { generateOnlineOrderSlipHtml, type OnlineOrderSlipData } from "@/lib/pos/receiptFormatter";

export interface OnlineQueueOrder extends OnlineOrderSlipData {
  id: string;
  status: string;
  paymentStatus: string;
  printedAt?: string | null;
  items: Array<{
    id: string;
    productId: string | null;
    name: string;
    unit: string;
    quantity: number;
    price: number;
    subtotal: number;
    itemCode?: string | null;
    currentStock?: number | null;
  }>;
}

interface Props {
  open: boolean;
  onClose: () => void;
  orders: OnlineQueueOrder[];
  canAcceptAndPrint: boolean;
  onRefresh: () => void;
  paperWidth?: "58mm" | "80mm";
}

function printHtmlSlip(html: string) {
  const iframe = document.createElement("iframe");
  iframe.style.position = "fixed";
  iframe.style.right = "0";
  iframe.style.bottom = "0";
  iframe.style.width = "0";
  iframe.style.height = "0";
  iframe.style.border = "0";
  document.body.appendChild(iframe);

  const doc = iframe.contentWindow?.document;
  if (doc) {
    doc.open();
    doc.write(html);
    doc.close();
    setTimeout(() => {
      try {
        iframe.contentWindow?.focus();
        iframe.contentWindow?.print();
      } finally {
        setTimeout(() => {
          if (iframe.parentNode) document.body.removeChild(iframe);
        }, 1200);
      }
    }, 220);
  }
}

export function OnlineOrdersQueueDrawer({
  open,
  onClose,
  orders,
  canAcceptAndPrint,
  onRefresh,
  paperWidth = "80mm",
}: Props) {
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  if (!open) return null;

  const handleAcceptAndPrint = async (order: OnlineQueueOrder) => {
    setBusyId(order.id);
    setError(null);
    try {
      const res = await fetch(`/api/admin/orders/${order.id}/status`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          status: "CONFIRMED",
          markPrinted: true,
          note: "Accepted & printed on store thermal printer",
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Failed to accept order");
        return;
      }

      // Print 80mm RETSOL RTP-81 packing slip ONLY after Admin/Manager accepts
      if (typeof window !== "undefined" && window.quickcartDesktop?.isElectron && window.quickcartDesktop.printOrderSlip) {
        await window.quickcartDesktop.printOrderSlip(order);
      } else {
        const html = generateOnlineOrderSlipHtml(order, paperWidth);
        printHtmlSlip(html);
      }
      onRefresh();
    } catch {
      setError("Network error while accepting order");
    } finally {
      setBusyId(null);
    }
  };

  const handleReprint = async (order: OnlineQueueOrder) => {
    if (typeof window !== "undefined" && window.quickcartDesktop?.isElectron && window.quickcartDesktop.printOrderSlip) {
      await window.quickcartDesktop.printOrderSlip(order);
      return;
    }
    const html = generateOnlineOrderSlipHtml(order, paperWidth);
    printHtmlSlip(html);
  };

  const handleCancel = async (order: OnlineQueueOrder) => {
    if (!window.confirm(`Cancel order ${order.orderNumber} and restore stock?`)) return;
    setBusyId(order.id);
    setError(null);
    try {
      const res = await fetch(`/api/admin/orders/${order.id}/status`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          status: "CANCELLED",
          note: "Rejected at store counter (item unavailable)",
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Failed to cancel order");
        return;
      }
      onRefresh();
    } catch {
      setError("Network error while cancelling order");
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-slate-900/50 backdrop-blur-xs">
      <div className="flex h-full w-full max-w-lg flex-col bg-white shadow-2xl">
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
          <div>
            <h2 className="text-lg font-extrabold text-slate-900 flex items-center gap-2">
              <Smartphone size={20} className="text-orange-500" />
              Incoming Online App Orders
            </h2>
            <p className="text-xs text-slate-500">
              Verify stock availability before clicking Accept &amp; Print ({paperWidth} RETSOL).
            </p>
          </div>
          <button
            onClick={onClose}
            className="rounded-lg p-2 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
          >
            <X size={20} />
          </button>
        </div>

        {error && (
          <div className="mx-5 mt-3 rounded-lg bg-red-50 border border-red-200 px-3 py-2 text-xs font-semibold text-red-700">
            {error}
          </div>
        )}

        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {orders.length === 0 ? (
            <div className="py-16 text-center text-slate-400">
              <Package size={36} className="mx-auto mb-2 opacity-40" />
              <div className="text-sm font-semibold">No active online orders right now.</div>
            </div>
          ) : (
            orders.map((order) => {
              const isNew = order.status === "PLACED";
              const isBusy = busyId === order.id;

              return (
                <div
                  key={order.id}
                  className={`rounded-xl border p-4 shadow-xs ${
                    isNew
                      ? "border-orange-300 bg-orange-50/40"
                      : "border-slate-200 bg-white"
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-sm font-extrabold text-slate-900">
                          {order.orderNumber}
                        </span>
                        <span
                          className={`rounded-full px-2 py-0.5 text-2xs font-bold ${
                            isNew
                              ? "bg-orange-500 text-white"
                              : "bg-emerald-100 text-emerald-800"
                          }`}
                        >
                          {order.status}
                        </span>
                        <span className="rounded bg-slate-100 px-1.5 py-0.5 text-2xs font-bold text-slate-600">
                          {order.paymentMethod}
                        </span>
                      </div>
                      <div className="mt-1 text-xs font-semibold text-slate-700">
                        {order.customerName} • {order.customerPhone}
                      </div>
                      <div className="text-xs text-slate-500">{order.addressLine}</div>
                    </div>
                    <div className="text-right">
                      <div className="text-base font-extrabold text-slate-900">
                        {formatMoney(order.total)}
                      </div>
                      <div className="text-2xs text-slate-400 flex items-center justify-end gap-1">
                        <Clock size={11} />
                        {new Date(order.createdAt).toLocaleTimeString("en-IN", {
                          hour: "2-digit",
                          minute: "2-digit",
                        })}
                      </div>
                    </div>
                  </div>

                  {/* Items list */}
                  <div className="mt-3 rounded-lg bg-white/90 border border-slate-100 p-2.5 space-y-1.5">
                    {order.items.map((item) => (
                      <div
                        key={item.id}
                        className="flex items-center justify-between text-xs"
                      >
                        <div>
                          <span className="font-semibold text-slate-800">{item.name}</span>{" "}
                          <span className="text-slate-400">({item.unit})</span>
                          {item.itemCode && (
                            <span className="ml-1.5 font-mono text-2xs text-slate-400">
                              #{item.itemCode}
                            </span>
                          )}
                        </div>
                        <div className="font-bold text-slate-900">
                          ×{item.quantity} • {formatMoney(item.subtotal)}
                        </div>
                      </div>
                    ))}
                  </div>

                  {/* Actions */}
                  <div className="mt-3 flex flex-wrap items-center justify-end gap-2">
                    {isNew ? (
                      canAcceptAndPrint ? (
                        <>
                          <button
                            onClick={() => handleCancel(order)}
                            disabled={isBusy}
                            className="inline-flex items-center gap-1 rounded-lg border border-red-200 bg-white px-3 py-1.5 text-xs font-bold text-red-600 hover:bg-red-50 disabled:opacity-50"
                          >
                            <XCircle size={14} />
                            Unavailable / Cancel
                          </button>
                          <button
                            onClick={() => handleAcceptAndPrint(order)}
                            disabled={isBusy}
                            className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-1.5 text-xs font-bold text-white hover:bg-emerald-700 disabled:opacity-50"
                          >
                            <CheckCircle2 size={14} />
                            <Printer size={14} />
                            {isBusy ? "Processing..." : "Accept & Print Slip"}
                          </button>
                        </>
                      ) : (
                        <span className="text-2xs font-semibold text-amber-700">
                          Waiting for Admin/Manager to accept &amp; print
                        </span>
                      )
                    ) : (
                      <button
                        onClick={() => handleReprint(order)}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-50"
                      >
                        <Printer size={14} />
                        Reprint Slip ({paperWidth})
                      </button>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
