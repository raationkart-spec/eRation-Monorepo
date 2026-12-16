"use client";
import React, { useState, useEffect } from "react";
import { X, RefreshCw, Printer, Clock, AlertCircle } from "lucide-react";
import type { ReceiptData } from "@/lib/types";

interface RecentOrdersDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  onReprintReceipt: (receipt: ReceiptData) => void;
}

export function RecentOrdersDrawer({
  isOpen,
  onClose,
  onReprintReceipt,
}: RecentOrdersDrawerProps) {
  const [orders, setOrders] = useState<any[]>([]);
  const [loading, setLoading] = useState<boolean>(false);
  const [reprintingId, setReprintingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const fetchRecent = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/admin/pos/orders/recent");
      if (res.ok) {
        const data = await res.json();
        setOrders(data.orders || []);
      } else {
        const err = await res.json().catch(() => ({}));
        setError(err.error || "Failed to load recent orders");
      }
    } catch (e: any) {
      setError(e.message || "Network error loading orders");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (isOpen) {
      fetchRecent();
    }
  }, [isOpen]);

  const handleReprint = async (orderId: string) => {
    setReprintingId(orderId);
    try {
      const res = await fetch(`/api/admin/pos/orders/${orderId}/receipt`);
      if (res.ok) {
        const data = await res.json();
        if (data.receipt) {
          onReprintReceipt(data.receipt);
        }
      }
    } catch (e) {
      console.error("Failed to fetch receipt for reprint:", e);
    } finally {
      setReprintingId(null);
    }
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/50 backdrop-blur-xs animate-fade-in">
      <div className="bg-white w-full max-w-md h-full shadow-2xl flex flex-col border-l border-slate-200">
        {/* Header */}
        <div className="flex items-center justify-between p-4 border-b border-slate-100 bg-slate-50">
          <div className="flex items-center gap-2">
            <Clock size={18} className="text-orange-500" />
            <h2 className="text-sm font-extrabold text-slate-800">Recent POS Orders</h2>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={fetchRecent}
              disabled={loading}
              className="p-1.5 text-slate-400 hover:text-slate-600 rounded-lg hover:bg-slate-200 transition"
              title="Refresh"
            >
              <RefreshCw size={16} className={loading ? "animate-spin" : ""} />
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 text-slate-400 hover:text-slate-600 rounded-lg hover:bg-slate-200 transition"
            >
              <X size={18} />
            </button>
          </div>
        </div>

        {/* List */}
        <div className="flex-1 overflow-y-auto p-4 space-y-3">
          {error && (
            <div className="p-3 bg-red-50 text-red-700 text-xs rounded-lg flex items-center gap-2 border border-red-200">
              <AlertCircle size={16} />
              <span>{error}</span>
            </div>
          )}

          {loading && orders.length === 0 ? (
            <div className="text-center py-12 text-slate-400 text-xs">
              Loading recent sales...
            </div>
          ) : orders.length === 0 ? (
            <div className="text-center py-12 text-slate-400 text-xs">
              No recent POS orders found today.
            </div>
          ) : (
            orders.map((order) => (
              <div
                key={order.id}
                className="p-3.5 bg-slate-50 hover:bg-white rounded-xl border border-slate-200 hover:shadow-xs transition space-y-2"
              >
                <div className="flex items-center justify-between">
                  <span className="text-xs font-black text-slate-900 font-mono">
                    {order.orderNumber}
                  </span>
                  <span className="text-xs font-bold text-orange-600">
                    ₹{(order.total / 100).toFixed(2)}
                  </span>
                </div>

                <div className="flex items-center justify-between text-2xs text-slate-500">
                  <span>{new Date(order.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
                  <span>{order.itemCount} items • {order.paymentMethod}</span>
                </div>

                <div className="flex items-center justify-between pt-1 border-t border-slate-100">
                  <span className="text-2xs text-slate-400">
                    Cashier: {order.cashierName}
                  </span>
                  <button
                    type="button"
                    onClick={() => handleReprint(order.id)}
                    disabled={reprintingId === order.id}
                    className="px-2.5 py-1 text-2xs font-bold bg-slate-800 hover:bg-slate-900 text-white rounded-md flex items-center gap-1.5 transition active:scale-95"
                  >
                    <Printer size={12} />
                    <span>{reprintingId === order.id ? "Loading..." : "Reprint"}</span>
                  </button>
                </div>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
