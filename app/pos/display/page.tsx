"use client";

import React, { useEffect, useReducer, useState } from "react";
import QRCode from "qrcode";
import {
  INITIAL_CUSTOMER_DISPLAY_STATE,
  publishCustomerDisplayMessage,
  reduceCustomerDisplayState,
  subscribeCustomerDisplay,
} from "@/lib/pos/customerDisplay";

const ROTATING_OFFERS = [
  "Fresh Groceries • Best Everyday Prices",
  "Save More on Daily Staples, Dairy & Atta",
  "Fast UPI & Cash Checkout — Ask About Today's Deals",
  "Thank You for Shopping With Us!",
];

function formatRupees(paise: number): string {
  const safe = Number.isFinite(paise) ? paise : 0;
  const rupees = safe / 100;
  return Number.isInteger(rupees)
    ? rupees.toLocaleString("en-IN")
    : rupees.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

export default function CustomerDisplayPage() {
  const [state, dispatch] = useReducer(
    reduceCustomerDisplayState,
    INITIAL_CUSTOMER_DISPLAY_STATE
  );
  const [offerIdx, setOfferIdx] = useState(0);
  const [clockText, setClockText] = useState("");
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);

  // Subscribe to same-origin BroadcastChannel updates from the POS cashier window
  useEffect(() => {
    const unsubscribe = subscribeCustomerDisplay((msg) => {
      dispatch(msg);
    });
    publishCustomerDisplayMessage({ type: "sync-request" });
    return unsubscribe;
  }, []);

  // Rotate idle offers every 5 seconds
  useEffect(() => {
    const timer = setInterval(() => {
      setOfferIdx((idx) => (idx + 1) % ROTATING_OFFERS.length);
    }, 5000);
    return () => clearInterval(timer);
  }, []);

  // Live clock for idle/header display
  useEffect(() => {
    const updateClock = () => {
      setClockText(
        new Date().toLocaleTimeString("en-IN", {
          hour: "2-digit",
          minute: "2-digit",
          hour12: true,
        })
      );
    };
    updateClock();
    const timer = setInterval(updateClock, 15000);
    return () => clearInterval(timer);
  }, []);

  // Generate client-side UPI QR code whenever payment payload updates
  useEffect(() => {
    if (state.mode !== "pay" || !state.upiPayload) {
      setQrDataUrl(null);
      return;
    }
    let cancelled = false;
    QRCode.toDataURL(state.upiPayload, {
      width: 360,
      margin: 2,
      color: {
        dark: "#0f172a",
        light: "#ffffff",
      },
    })
      .then((url) => {
        if (!cancelled) setQrDataUrl(url);
      })
      .catch((err) => {
        console.error("Failed to generate UPI QR:", err);
        if (!cancelled) setQrDataUrl(null);
      });
    return () => {
      cancelled = true;
    };
  }, [state]);

  return (
    <main className="min-h-screen w-full bg-slate-950 text-white flex flex-col justify-between p-8 md:p-12 select-none overflow-hidden">
      {/* Top Bar */}
      <header className="flex items-center justify-between border-b border-slate-800 pb-5">
        <div className="flex items-center gap-4">
          <div className="w-4 h-4 rounded-full bg-emerald-400 animate-pulse" />
          <h1 className="text-3xl md:text-4xl font-black tracking-tight text-white">
            {state.storeName}
          </h1>
        </div>
        <div className="text-2xl md:text-3xl font-bold tabular-nums text-slate-300">
          {clockText}
        </div>
      </header>

      {/* Idle State */}
      {state.mode === "idle" && (
        <section className="flex-1 flex flex-col items-center justify-center text-center gap-8 py-12">
          <p className="text-xl uppercase tracking-[0.25em] text-emerald-400 font-bold">
            Welcome to
          </p>
          <h2 className="text-6xl md:text-8xl font-black tracking-tight text-white">
            {state.storeName}
          </h2>
          <div className="max-w-3xl px-8 py-5 rounded-2xl bg-slate-900 border border-slate-800">
            <p className="text-2xl md:text-4xl font-semibold text-amber-300">
              {ROTATING_OFFERS[offerIdx]}
            </p>
          </div>
          <p className="text-4xl md:text-5xl font-bold tabular-nums text-slate-400 mt-4">
            {clockText}
          </p>
        </section>
      )}

      {/* Cart State */}
      {state.mode === "cart" && (
        <section className="flex-1 grid grid-cols-1 lg:grid-cols-12 gap-8 py-6 min-h-0">
          {/* Itemized Lines */}
          <div className="lg:col-span-8 flex flex-col bg-slate-900/90 border border-slate-800 rounded-3xl p-6 overflow-hidden">
            <div className="grid grid-cols-12 text-sm md:text-base uppercase tracking-wider text-slate-400 font-bold pb-3 border-b border-slate-800">
              <div className="col-span-6">Item</div>
              <div className="col-span-2 text-right">Qty</div>
              <div className="col-span-2 text-right">Rate</div>
              <div className="col-span-2 text-right">Amount</div>
            </div>
            <div className="flex-1 overflow-y-auto divide-y divide-slate-800/80 pr-1">
              {state.lines.map((line) => {
                const isLast = line.key === state.lastAddedKey;
                return (
                  <div
                    key={line.key}
                    className={`grid grid-cols-12 items-center py-4 px-3 rounded-xl transition-colors ${
                      isLast ? "bg-emerald-500/20 border border-emerald-400/50 my-1" : ""
                    }`}
                  >
                    <div className="col-span-6 pr-3">
                      <p className="text-2xl md:text-3xl font-bold text-white truncate">
                        {line.name}
                      </p>
                    </div>
                    <div className="col-span-2 text-right text-xl md:text-2xl font-semibold tabular-nums text-slate-200">
                      {line.qtyLabel}
                    </div>
                    <div className="col-span-2 text-right text-xl md:text-2xl tabular-nums text-slate-300">
                      ₹{formatRupees(line.rate)}
                    </div>
                    <div className="col-span-2 text-right text-2xl md:text-3xl font-extrabold tabular-nums text-white">
                      ₹{formatRupees(line.amount)}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Running Total & Savings */}
          <div className="lg:col-span-4 flex flex-col justify-between bg-slate-900 border border-slate-800 rounded-3xl p-8">
            <div className="space-y-4">
              <p className="text-xl uppercase tracking-widest text-slate-400 font-bold">
                Items in Cart
              </p>
              <p className="text-5xl font-black tabular-nums text-white">
                {state.itemCount}
              </p>
            </div>

            {state.savings > 0 && (
              <div className="rounded-2xl bg-emerald-500/20 border border-emerald-400/60 px-6 py-5">
                <p className="text-2xl md:text-3xl font-extrabold text-emerald-300 tabular-nums">
                  You saved ₹{formatRupees(state.savings)}
                </p>
              </div>
            )}

            <div className="border-t border-slate-800 pt-6">
              <p className="text-xl uppercase tracking-widest text-slate-400 font-bold mb-2">
                Total Payable
              </p>
              <p className="text-6xl md:text-7xl font-black tabular-nums text-amber-300 leading-none">
                ₹{formatRupees(state.total)}
              </p>
            </div>
          </div>
        </section>
      )}

      {/* Pay State (UPI QR) */}
      {state.mode === "pay" && (
        <section className="flex-1 flex flex-col lg:flex-row items-center justify-center gap-12 py-8">
          <div className="bg-white p-6 rounded-3xl shadow-2xl flex items-center justify-center">
            {qrDataUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={qrDataUrl}
                alt="UPI Payment QR Code"
                className="w-72 h-72 md:w-88 md:h-88"
              />
            ) : (
              <div className="w-72 h-72 flex items-center justify-center text-slate-900 font-bold text-xl">
                Generating QR...
              </div>
            )}
          </div>

          <div className="flex flex-col items-center lg:items-start text-center lg:text-left gap-6 max-w-xl">
            <p className="text-2xl uppercase tracking-widest text-slate-400 font-bold">
              Amount Due
            </p>
            <p className="text-7xl md:text-8xl font-black tabular-nums text-amber-300 leading-none">
              ₹{formatRupees(state.amountDue)}
            </p>
            <p className="text-3xl md:text-4xl font-bold text-white">
              Scan &amp; pay with any UPI app
            </p>
            <div className="flex flex-wrap items-center gap-4 pt-2">
              <span className="px-5 py-2.5 rounded-xl bg-slate-800 border border-slate-700 text-2xl font-bold text-white">
                GPay
              </span>
              <span className="px-5 py-2.5 rounded-xl bg-slate-800 border border-slate-700 text-2xl font-bold text-white">
                PhonePe
              </span>
              <span className="px-5 py-2.5 rounded-xl bg-slate-800 border border-slate-700 text-2xl font-bold text-white">
                Paytm
              </span>
            </div>
          </div>
        </section>
      )}

      {/* Done State */}
      {state.mode === "done" && (
        <section className="flex-1 flex flex-col items-center justify-center text-center gap-8 py-12">
          <div className="px-8 py-4 rounded-full bg-emerald-500/20 border-2 border-emerald-400 text-emerald-300 text-4xl md:text-5xl font-black">
            Paid ✓
          </div>
          <h2 className="text-6xl md:text-8xl font-black text-white">
            Thank you!
          </h2>
          {state.changeDue > 0 && (
            <div className="px-10 py-6 rounded-3xl bg-amber-400 text-slate-950">
              <p className="text-4xl md:text-6xl font-black tabular-nums">
                Change: ₹{formatRupees(state.changeDue)}
              </p>
            </div>
          )}
          {state.billNo && (
            <p className="text-2xl text-slate-400 font-semibold">
              Bill #{state.billNo}
            </p>
          )}
        </section>
      )}

      {/* Footer */}
      <footer className="border-t border-slate-800 pt-4 flex items-center justify-between text-slate-500 text-base md:text-lg">
        <span>Customer Display</span>
        <span>All prices inclusive of applicable taxes</span>
      </footer>
    </main>
  );
}
