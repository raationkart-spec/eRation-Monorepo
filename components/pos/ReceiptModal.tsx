"use client";
import React, { useEffect } from "react";
import { CheckCircle2, Printer, Plus, X } from "lucide-react";
import { ThermalReceipt } from "./ThermalReceipt";
import type { ReceiptData } from "@/lib/types";

interface ReceiptModalProps {
  isOpen: boolean;
  onClose: () => void;
  receipt: ReceiptData | null;
  onPrint: () => Promise<void>;
  isPrinting: boolean;
}

export function ReceiptModal({
  isOpen,
  onClose,
  receipt,
  onPrint,
  isPrinting,
}: ReceiptModalProps) {
  useEffect(() => {
    if (!isOpen) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Enter" || e.key === "Escape") {
        onClose();
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen || !receipt) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-4 animate-fade-in">
      <div className="bg-white w-full max-w-xl rounded-2xl shadow-2xl border border-slate-200 overflow-hidden flex flex-col max-h-[90vh]">
        {/* Top Header */}
        <div className="bg-emerald-600 text-white p-5 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="p-2 bg-emerald-700/80 rounded-full">
              <CheckCircle2 size={24} className="text-white" />
            </div>
            <div>
              <h2 className="text-lg font-black tracking-tight">Order #{receipt.orderNumber}</h2>
              <p className="text-xs text-emerald-100">Sale recorded and stock updated atomically</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 text-emerald-200 hover:text-white rounded-lg hover:bg-emerald-700 transition"
          >
            <X size={18} />
          </button>
        </div>

        {/* Change Banner if Cash */}
        {receipt.paymentMethod === "CASH" && (receipt.changeDue || 0) > 0 && (
          <div className="bg-emerald-50 border-b border-emerald-100 px-6 py-3 flex items-center justify-between">
            <span className="text-xs font-bold text-emerald-800">Change to Return Customer:</span>
            <span className="text-xl font-black text-emerald-700">
              ₹{((receipt.changeDue || 0) / 100).toFixed(2)}
            </span>
          </div>
        )}

        {/* Scrollable Receipt Preview */}
        <div className="flex-1 overflow-y-auto p-4 bg-slate-100 flex justify-center">
          <div className="bg-white shadow-md rounded-lg p-2 border border-slate-200">
            <ThermalReceipt receipt={receipt} paperWidth="80mm" />
          </div>
        </div>

        {/* Action Controls */}
        <div className="p-4 bg-white border-t border-slate-200 flex items-center justify-between gap-3">
          <button
            type="button"
            onClick={onPrint}
            disabled={isPrinting}
            className="px-5 py-2.5 bg-slate-800 hover:bg-slate-900 disabled:opacity-50 text-white text-xs font-bold rounded-xl flex items-center gap-2 shadow-xs transition"
          >
            <Printer size={16} />
            <span>{isPrinting ? "Printing..." : "Reprint Receipt"}</span>
          </button>

          <button
            type="button"
            autoFocus
            onClick={onClose}
            className="px-6 py-2.5 bg-gradient-to-r from-orange-500 to-amber-600 hover:from-orange-600 hover:to-amber-700 text-white text-xs font-extrabold rounded-xl flex items-center gap-2 shadow-md transition"
          >
            <Plus size={16} />
            <span>New Sale (Enter)</span>
          </button>
        </div>
      </div>
    </div>
  );
}
