"use client";
import React, { useState, useEffect, useCallback } from "react";
import { X, Banknote, QrCode, CreditCard, HelpCircle, Check, Loader2 } from "lucide-react";
import { parseCashTendered } from "@/lib/pos/payload";
import type { PaymentMethod } from "@/lib/types";

interface PaymentModalProps {
  isOpen: boolean;
  onClose: () => void;
  subtotal: number; // paise
  onConfirm: (paymentData: {
    method: PaymentMethod;
    amount: number;
    tendered?: number;
    reference?: string;
    customerName?: string;
    customerPhone?: string;
    notes?: string;
  }) => Promise<void>;
  isProcessing: boolean;
}

export function PaymentModal({
  isOpen,
  onClose,
  subtotal,
  onConfirm,
  isProcessing,
}: PaymentModalProps) {
  const [method, setMethod] = useState<PaymentMethod>("CASH");
  const [tenderedInput, setTenderedInput] = useState<string>("");
  const [reference, setReference] = useState<string>("");
  const [customerName, setCustomerName] = useState<string>("");
  const [customerPhone, setCustomerPhone] = useState<string>("");
  const [notes, setNotes] = useState<string>("");

  const subtotalRupees = subtotal / 100;
  const tenderedPaise = parseCashTendered(tenderedInput);
  const isShortage = method === "CASH" && tenderedPaise !== undefined && tenderedPaise < subtotal;
  const requiresTendered = method === "CASH" && tenderedPaise === undefined;
  const paymentInvalid = requiresTendered || isShortage;
  const changeDue = Math.max(0, (tenderedPaise ?? 0) - subtotal);

  useEffect(() => {
    if (!isOpen) {
      setMethod("CASH");
      setTenderedInput("");
      setCustomerName("");
      setCustomerPhone("");
      setReference("");
      setNotes("");
    }
  }, [isOpen]);

  const handleConfirm = useCallback(async () => {
    if (paymentInvalid || isProcessing) return;

    await onConfirm({
      method,
      amount: subtotal,
      tendered: method === "CASH" ? tenderedPaise : subtotal,
      reference: reference.trim() || undefined,
      customerName: customerName.trim() || undefined,
      customerPhone: customerPhone.trim() || undefined,
      notes: notes.trim() || undefined,
    });
  }, [
    paymentInvalid,
    isProcessing,
    onConfirm,
    method,
    subtotal,
    tenderedPaise,
    reference,
    customerName,
    customerPhone,
    notes,
  ]);

  // Keyboard navigation
  useEffect(() => {
    if (!isOpen) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !isProcessing) {
        onClose();
      } else if (e.key === "Enter" && !(e.target instanceof HTMLButtonElement) && !isProcessing && !paymentInvalid) {
        handleConfirm();
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isOpen, isProcessing, paymentInvalid, onClose, handleConfirm]);

  if (!isOpen) return null;

  const quickCashAmounts = [100, 200, 500, 1000].filter((amount) => amount > subtotalRupees);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-4 animate-fade-in">
      <div className="bg-white w-full max-w-lg rounded-2xl shadow-2xl border border-slate-200 overflow-hidden flex flex-col">
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-100 bg-slate-50">
          <div>
            <h2 className="text-base font-extrabold text-slate-800">Collect Payment</h2>
            <p className="text-xs text-slate-500">Select manual payment method and record transaction</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={isProcessing}
            className="p-1.5 text-slate-400 hover:text-slate-600 rounded-lg hover:bg-slate-200 transition"
          >
            <X size={18} />
          </button>
        </div>

        <div className="p-6 space-y-5 flex-1 overflow-y-auto">
          {/* Total Amount Display */}
          <div className="bg-slate-900 text-white rounded-xl p-4 flex items-center justify-between">
            <div>
              <span className="text-2xs uppercase tracking-wider text-slate-400 font-bold block">
                Total Payable
              </span>
              <span className="text-2xl font-black text-orange-400">
                ₹{subtotalRupees.toFixed(2)}
              </span>
            </div>
            <div className="text-right">
              <span className="text-2xs text-slate-400 block font-semibold">Channel</span>
              <span className="text-xs font-bold bg-slate-800 px-2 py-0.5 rounded text-emerald-400">
                Counter POS
              </span>
            </div>
          </div>

          {/* Payment Method Tabs */}
          <div>
            <label className="text-xs font-extrabold text-slate-700 block mb-2">
              Payment Method
            </label>
            <div className="grid grid-cols-4 gap-2">
              {[
                { id: "CASH", label: "Cash (1)", icon: Banknote },
                { id: "UPI", label: "UPI (2)", icon: QrCode },
                { id: "CARD", label: "Card (3)", icon: CreditCard },
                { id: "OTHER", label: "Other (4)", icon: HelpCircle },
              ].map((tab) => {
                const Icon = tab.icon;
                const active = method === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setMethod(tab.id as PaymentMethod)}
                    className={`flex flex-col items-center justify-center p-3 rounded-xl border text-xs font-bold transition ${
                      active
                        ? "bg-orange-500 text-white border-orange-500 shadow-sm"
                        : "bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100"
                    }`}
                  >
                    <Icon size={20} className="mb-1" />
                    <span>{tab.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Cash Details */}
          {method === "CASH" && (
            <div className="bg-amber-50/60 p-4 rounded-xl border border-amber-200/80 space-y-3">
              <div>
                <label className="text-xs font-bold text-slate-700 block mb-1">
                  Cash Tendered (₹)
                </label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  autoFocus
                  value={tenderedInput}
                  onChange={(e) => setTenderedInput(e.target.value)}
                  className="w-full text-xl font-black text-slate-900 bg-white border border-amber-300 rounded-lg p-2.5 focus:ring-2 focus:ring-orange-500 outline-none"
                  placeholder="Enter amount"
                />
              </div>

              {/* Quick Cash Buttons */}
              <div className="flex flex-wrap gap-1.5">
                <button
                  type="button"
                  onClick={() => setTenderedInput(subtotalRupees.toFixed(2))}
                  className="min-h-10 px-2.5 text-xs font-bold bg-white text-slate-700 border border-slate-300 rounded-md hover:bg-amber-100"
                >
                  Exact
                </button>
                {quickCashAmounts.map((amount) => (
                  <button
                    key={amount}
                    type="button"
                    onClick={() => setTenderedInput(amount.toString())}
                    className="px-2.5 py-1 text-xs font-bold bg-white text-slate-700 border border-slate-300 rounded-md hover:bg-amber-100 transition"
                  >
                    ₹{amount}
                  </button>
                ))}
              </div>

              {/* Change Output */}
              <div className="flex items-center justify-between pt-2 border-t border-amber-200">
                <span className="text-xs font-bold text-slate-600">Change Due:</span>
                <span
                  className={`text-lg font-black tabular-nums ${
                    isShortage ? "text-red-600" : "text-emerald-700"
                  }`}
                >
                  {tenderedPaise === undefined
                    ? "—"
                    : isShortage
                      ? `Short by ₹${((subtotal - tenderedPaise) / 100).toFixed(2)}`
                      : `₹${(changeDue / 100).toFixed(2)}`}
                </span>
              </div>
            </div>
          )}

          {/* UPI or Card Reference */}
          {(method === "UPI" || method === "CARD" || method === "OTHER") && (
            <div className="space-y-1">
              <label className="text-xs font-bold text-slate-700 block">
                {method === "UPI"
                  ? "UPI Transaction Ref / UTR (Optional)"
                  : method === "CARD"
                  ? "Card Last 4 Digits / Approval Code (Optional)"
                  : "Payment Reference / Notes"}
              </label>
              <input
                type="text"
                autoFocus
                value={reference}
                onChange={(e) => setReference(e.target.value)}
                placeholder={
                  method === "UPI"
                    ? "e.g. 3291827491"
                    : method === "CARD"
                    ? "e.g. 4111 or AUTH1234"
                    : "e.g. Store credit voucher"
                }
                className="w-full text-sm font-semibold text-slate-900 bg-slate-50 border border-slate-300 rounded-lg p-2.5 focus:ring-2 focus:ring-orange-500 outline-none"
              />
            </div>
          )}

          {/* Customer Metadata (Optional) */}
          <div className="grid grid-cols-2 gap-3 pt-1 border-t border-slate-100">
            <div>
              <label className="text-2xs font-bold text-slate-500 block mb-1">
                Customer Name (Optional)
              </label>
              <input
                type="text"
                value={customerName}
                onChange={(e) => setCustomerName(e.target.value)}
                placeholder="Walk-in Customer"
                className="w-full text-xs bg-slate-50 border border-slate-200 rounded-lg p-2 focus:ring-1 focus:ring-orange-500 outline-none"
              />
            </div>
            <div>
              <label className="text-2xs font-bold text-slate-500 block mb-1">
                Customer Mobile (Optional)
              </label>
              <input
                type="tel"
                value={customerPhone}
                onChange={(e) => setCustomerPhone(e.target.value)}
                placeholder="10-digit mobile"
                className="w-full text-xs bg-slate-50 border border-slate-200 rounded-lg p-2 focus:ring-1 focus:ring-orange-500 outline-none"
              />
            </div>
          </div>
        </div>

        {/* Footer Actions */}
        <div className="p-4 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-3">
          <button
            type="button"
            onClick={onClose}
            disabled={isProcessing}
            className="px-4 py-2.5 text-xs font-bold text-slate-600 hover:bg-slate-200 rounded-xl transition"
          >
            Cancel (Esc)
          </button>
          <button
            type="button"
            onClick={handleConfirm}
            disabled={isProcessing || paymentInvalid}
            className="px-6 py-2.5 bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-700 hover:to-teal-700 disabled:from-slate-300 disabled:to-slate-300 text-white font-extrabold text-sm rounded-xl shadow-md flex items-center gap-2 transition"
          >
            {isProcessing ? (
              <>
                <Loader2 size={16} className="animate-spin" />
                <span>Recording Sale...</span>
              </>
            ) : (
              <>
                <Check size={16} />
                <span>Complete Sale (Enter)</span>
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
}
