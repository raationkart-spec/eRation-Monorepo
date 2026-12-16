"use client";
import React from "react";
import { Plus, Minus, Trash2, ShoppingCart, ArrowRight } from "lucide-react";
import type { Product } from "@/lib/types";

export interface POSCartItem {
  product: Product;
  quantity: number;
}

interface CartPanelProps {
  items: POSCartItem[];
  onUpdateQty: (productId: string, quantity: number) => void;
  onRemoveItem: (productId: string) => void;
  onClearCart: () => void;
  onOpenPayment: () => void;
  subtotal: number;
}

export function CartPanel({
  items,
  onUpdateQty,
  onRemoveItem,
  onClearCart,
  onOpenPayment,
  subtotal,
}: CartPanelProps) {
  const totalItemCount = items.reduce((acc, item) => acc + item.quantity, 0);

  return (
    <div className="flex flex-col h-full bg-white rounded-xl shadow-xs border border-slate-200">
      {/* Top Header */}
      <div className="flex items-center justify-between p-4 border-b border-slate-100">
        <div className="flex items-center gap-2">
          <div className="p-2 bg-orange-100 text-orange-600 rounded-lg">
            <ShoppingCart size={18} />
          </div>
          <div>
            <h2 className="text-sm font-bold text-slate-800">Current Sale</h2>
            <p className="text-2xs text-slate-500">{totalItemCount} {totalItemCount === 1 ? 'item' : 'items'} in basket</p>
          </div>
        </div>

        {items.length > 0 && (
          <button
            onClick={onClearCart}
            type="button"
            className="text-xs font-semibold text-red-500 hover:text-red-700 hover:bg-red-50 px-2 py-1 rounded transition"
          >
            Clear Cart
          </button>
        )}
      </div>

      {/* Cart Items List */}
      <div className="flex-1 overflow-y-auto divide-y divide-slate-100 p-2">
        {items.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center text-center p-6 text-slate-400">
            <ShoppingCart size={40} className="mb-2 stroke-1 text-slate-300" />
            <p className="text-sm font-semibold text-slate-600">Cart is empty</p>
            <p className="text-xs text-slate-400 mt-1 max-w-[200px]">
              Scan barcode or click on catalog products to start a sale
            </p>
          </div>
        ) : (
          items.map(({ product, quantity }) => {
            const lineTotal = product.price * quantity;
            return (
              <div
                key={product.id}
                className="py-2.5 px-2 flex items-center justify-between gap-3 hover:bg-slate-50 rounded-lg group transition"
              >
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-1.5">
                    <span className="text-sm">{product.emoji || "📦"}</span>
                    <h3 className="text-xs font-bold text-slate-800 truncate">
                      {product.name}
                    </h3>
                  </div>
                  <div className="flex items-center gap-2 text-2xs text-slate-500 mt-0.5">
                    <span>₹{(product.price / 100).toFixed(0)} / {product.unit}</span>
                    {product.barcode && (
                      <span className="font-mono bg-slate-100 px-1 rounded text-slate-600">
                        {product.barcode}
                      </span>
                    )}
                  </div>
                </div>

                {/* Stepper */}
                <div className="flex items-center gap-1 bg-slate-100 p-0.5 rounded-lg border border-slate-200">
                  <button
                    type="button"
                    onClick={() => onUpdateQty(product.id, quantity - 1)}
                    className="p-1 hover:bg-white text-slate-600 rounded active:scale-95 transition"
                    title="Decrease quantity"
                  >
                    <Minus size={13} />
                  </button>
                  <input
                    type="number"
                    min="1"
                    max={product.stockQty}
                    value={quantity}
                    onChange={(e) => {
                      const val = parseInt(e.target.value, 10);
                      if (!isNaN(val) && val > 0) {
                        onUpdateQty(product.id, Math.min(val, product.stockQty));
                      }
                    }}
                    className="w-8 text-center text-xs font-bold bg-transparent border-0 p-0 focus:ring-0"
                  />
                  <button
                    type="button"
                    onClick={() => onUpdateQty(product.id, quantity + 1)}
                    disabled={quantity >= product.stockQty}
                    className="p-1 hover:bg-white text-slate-600 rounded disabled:opacity-40 active:scale-95 transition"
                    title="Increase quantity"
                  >
                    <Plus size={13} />
                  </button>
                </div>

                {/* Line Total & Remove */}
                <div className="flex items-center gap-2 text-right">
                  <span className="text-xs font-bold text-slate-900 w-16">
                    ₹{(lineTotal / 100).toFixed(2)}
                  </span>
                  <button
                    type="button"
                    onClick={() => onRemoveItem(product.id)}
                    className="text-slate-400 hover:text-red-600 p-1 rounded opacity-0 group-hover:opacity-100 transition"
                    title="Remove item"
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* Bill Summary & Checkout */}
      <div className="p-4 bg-slate-50 border-t border-slate-200 rounded-b-xl space-y-3">
        <div className="flex items-center justify-between text-xs text-slate-600">
          <span>Subtotal</span>
          <span className="font-bold">₹{(subtotal / 100).toFixed(2)}</span>
        </div>
        <div className="flex items-center justify-between text-base font-extrabold text-slate-900 border-t border-slate-200 pt-2">
          <span>Total Amount</span>
          <span className="text-xl text-orange-600">₹{(subtotal / 100).toFixed(2)}</span>
        </div>

        <button
          type="button"
          disabled={items.length === 0}
          onClick={onOpenPayment}
          className="w-full py-3.5 px-4 bg-gradient-to-r from-orange-500 to-amber-600 hover:from-orange-600 hover:to-amber-700 disabled:from-slate-300 disabled:to-slate-300 text-white font-extrabold text-sm rounded-xl shadow-md flex items-center justify-center gap-2 transition active:scale-[0.99]"
        >
          <span>Pay & Collect (F9)</span>
          <ArrowRight size={18} />
        </button>
      </div>
    </div>
  );
}
