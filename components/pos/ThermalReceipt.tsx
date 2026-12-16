"use client";
import React from "react";
import type { ReceiptData } from "@/lib/types";

interface ThermalReceiptProps {
  receipt: ReceiptData;
  paperWidth?: "58mm" | "80mm";
}

export function ThermalReceipt({ receipt, paperWidth = "80mm" }: ThermalReceiptProps) {
  const is58 = paperWidth === "58mm";

  return (
    <div
      className={`bg-white text-black font-mono text-xs leading-tight p-4 mx-auto select-none print:p-0 ${
        is58 ? "w-[58mm] text-[11px]" : "w-[80mm] text-xs"
      }`}
      style={{ fontFamily: "'Courier New', Courier, monospace" }}
    >
      {/* Header */}
      <div className="text-center pb-2">
        <img
          src="/semart-logo.png"
          alt="Semart"
          className="h-10 w-10 mx-auto mb-1 object-contain grayscale contrast-200"
        />
        <h1 className="text-base font-extrabold uppercase tracking-tight">
          {receipt.storeName}
        </h1>
        <p className="text-2xs text-gray-700 whitespace-pre-line">
          {receipt.storeAddress}
        </p>
        {receipt.storePhone && (
          <p className="text-2xs text-gray-700">Ph: {receipt.storePhone}</p>
        )}
      </div>

      <div className="border-t border-dashed border-black my-1.5" />

      {/* Order Info */}
      <div className="space-y-0.5 text-2xs">
        <div className="flex justify-between font-bold">
          <span>ORDER: {receipt.orderNumber}</span>
          <span className="uppercase">[{receipt.channel}]</span>
        </div>
        <div className="flex justify-between text-gray-700">
          <span>Date: {new Date(receipt.createdAt).toLocaleDateString()}</span>
          <span>Time: {new Date(receipt.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
        </div>
        {receipt.cashierName && (
          <div>Cashier: {receipt.cashierName}</div>
        )}
        {receipt.customerName && receipt.customerName !== "Walk-in Customer" && (
          <div>Customer: {receipt.customerName} {receipt.customerPhone ? `(${receipt.customerPhone})` : ""}</div>
        )}
      </div>

      <div className="border-t border-dashed border-black my-1.5" />

      {/* Items Table */}
      <div className="mb-1 text-2xs font-bold flex justify-between">
        <span className="w-1/2">ITEM</span>
        <span className="w-1/6 text-center">QTY</span>
        <span className="w-1/6 text-right">RATE</span>
        <span className="w-1/6 text-right">AMT</span>
      </div>

      <div className="border-t border-dashed border-black my-1" />

      <div className="space-y-1 my-1">
        {receipt.items.map((item, idx) => (
          <div key={idx} className="flex justify-between items-start text-2xs">
            <span className="w-1/2 font-semibold truncate pr-1">
              {item.name}
            </span>
            <span className="w-1/6 text-center">{item.quantity}</span>
            <span className="w-1/6 text-right">
              {(item.price / 100).toFixed(0)}
            </span>
            <span className="w-1/6 text-right font-bold">
              {(item.total / 100).toFixed(0)}
            </span>
          </div>
        ))}
      </div>

      <div className="border-t border-dashed border-black my-1.5" />

      {/* Totals */}
      <div className="space-y-0.5 text-2xs">
        <div className="flex justify-between">
          <span>Total Items:</span>
          <span>{receipt.items.reduce((acc, i) => acc + i.quantity, 0)}</span>
        </div>
        <div className="flex justify-between">
          <span>Subtotal:</span>
          <span>₹{(receipt.subtotal / 100).toFixed(2)}</span>
        </div>
        {receipt.discount > 0 && (
          <div className="flex justify-between">
            <span>Discount:</span>
            <span>-₹{(receipt.discount / 100).toFixed(2)}</span>
          </div>
        )}
        <div className="flex justify-between text-sm font-black border-t border-b border-black py-1 my-1">
          <span>NET AMOUNT:</span>
          <span>₹{(receipt.total / 100).toFixed(2)}</span>
        </div>
      </div>

      {/* Payment Details */}
      <div className="space-y-0.5 text-2xs mt-1">
        <div className="flex justify-between">
          <span>Paid Via:</span>
          <span className="font-bold">{receipt.paymentMethod}</span>
        </div>
        {receipt.paymentMethod === "CASH" && receipt.tendered !== undefined && (
          <>
            <div className="flex justify-between">
              <span>Cash Tendered:</span>
              <span>₹{(receipt.tendered / 100).toFixed(2)}</span>
            </div>
            <div className="flex justify-between font-bold text-xs">
              <span>Change Returned:</span>
              <span>₹{((receipt.changeDue || 0) / 100).toFixed(2)}</span>
            </div>
          </>
        )}
        {receipt.reference && (
          <div className="text-2xs text-gray-700 truncate">
            Ref: {receipt.reference}
          </div>
        )}
      </div>

      <div className="border-t border-dashed border-black my-2" />

      {/* Footer */}
      <div className="text-center text-2xs space-y-0.5 text-gray-700">
        <p className="font-bold">*** THANK YOU FOR SHOPPING ***</p>
        <p>Please visit again!</p>
        <p className="text-3xs text-gray-500 pt-1">
          POS Powered by Semart
        </p>
      </div>

      {/* Paper cut feed space */}
      <div className="h-6" />
    </div>
  );
}
