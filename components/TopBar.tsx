"use client";
import { useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { ChevronDown, Crosshair, Loader2, MapPin, Search, User, X, Zap } from "lucide-react";
import { useCatalog, useLocation } from "@/lib/store";
import { useHydrated } from "@/lib/useHydrated";
import { useToast, ToastHost } from "@/components/toast";
import { SearchBar } from "./SearchBar";

const SILIGURI_PINCODES = [
  { pin: "734001", area: "Hill Cart Road, Siliguri" },
  { pin: "734003", area: "Hakim Para, Siliguri" },
  { pin: "734004", area: "Deshbandhu Para, Siliguri" },
  { pin: "734005", area: "Pradhan Nagar, Siliguri" },
  { pin: "734006", area: "Sevoke Road, Siliguri" },
  { pin: "734008", area: "Matigara, Siliguri" },
];

export function TopBar() {
  const pathname = usePathname();
  const hydrated = useHydrated();
  const pincodes = useCatalog((s) => s.pincodes);
  const { pincode, city, isDetecting, setPincode, detectLocation } = useLocation();
  const showToast = useToast((s) => s.show);

  const [modalOpen, setModalOpen] = useState(false);
  const [inputPin, setInputPin] = useState("");
  const [errorMsg, setErrorMsg] = useState("");

  const displayPin = hydrated ? (pincode || "734001") : "734001";
  const displayCity = hydrated ? (city || "Siliguri") : "Siliguri";
  const isServiceable = pincodes.length === 0 || pincodes.includes(displayPin);
  const isHome = pathname === "/";

  const handleAutoDetect = async () => {
    const res = await detectLocation();
    if (res) {
      showToast(`Location detected: ${res.pincode} (${res.city}) 🎉`);
      setModalOpen(false);
      setErrorMsg("");
    } else {
      setErrorMsg("Location access denied or timed out. Please enter your pincode manually.");
    }
  };

  const handleManualSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const pin = inputPin.trim();
    if (!/^\d{6}$/.test(pin)) {
      setErrorMsg("Please enter a valid 6-digit pincode");
      return;
    }
    if (pincodes.length > 0 && !pincodes.includes(pin)) {
      setErrorMsg(`🚫 Pincode ${pin} is unserviceable. Delivery available only to Siliguri pincodes: ${pincodes.join(", ")}`);
      return;
    }
    setPincode(pin, "Siliguri Area");
    showToast(`Pincode set to ${pin} 👍`);
    setModalOpen(false);
    setInputPin("");
    setErrorMsg("");
  };

  const handleSelectPopular = (pin: string, area: string) => {
    setPincode(pin, area);
    showToast(`Pincode set to ${pin} (${area})`);
    setModalOpen(false);
    setErrorMsg("");
  };

  return (
    <>
      <header className="sticky top-0 z-50 w-full border-b border-orange-100/70 bg-white/85 backdrop-blur-md">
        <div className="mx-auto flex h-16 max-w-5xl items-center justify-between gap-2 px-4">
          <div className="flex items-center gap-3 min-w-0">
            <Link
              href="/"
              className="hidden sm:flex items-center gap-1.5 font-black text-slate-900 tracking-tight"
            >
              <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-orange-500 to-amber-600 text-white shadow-xs">
                <Zap size={17} className="fill-white/25" />
              </span>
              <span className="text-base">Semart</span>
            </Link>

            <button
              type="button"
              onClick={() => setModalOpen(true)}
              aria-label={`Change delivery pincode, currently ${displayPin} ${displayCity}`}
              className="flex items-center gap-2 rounded-2xl border border-slate-200/80 bg-slate-50/90 px-2.5 py-1.5 text-left hover:border-orange-300 hover:bg-orange-50/40 active:scale-95 transition"
            >
              <span
                className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full ${
                  isServiceable ? "bg-emerald-100 text-emerald-700" : "bg-red-100 text-red-600"
                }`}
              >
                <MapPin size={14} />
              </span>
              <div className="flex flex-col items-start min-w-0">
                <div className="flex items-center gap-1.5">
                  <span className="text-xs font-black leading-tight text-slate-900">10 mins</span>
                  <span
                    className={`rounded-full px-1.5 py-0.2 text-[9px] font-extrabold uppercase tracking-wide ${
                      isServiceable
                        ? "bg-emerald-100 text-emerald-800"
                        : "bg-red-100 text-red-700"
                    }`}
                  >
                    {isServiceable ? "Deliverable" : "Check"}
                  </span>
                </div>
                <div className="flex items-center gap-0.5 text-slate-500">
                  <span className="max-w-[140px] truncate text-[11px] font-semibold tabular-nums">
                    {displayPin} · {displayCity}
                  </span>
                  <ChevronDown size={12} className="text-slate-400 shrink-0" />
                </div>
              </div>
            </button>
          </div>

          <div className="flex items-center gap-2.5">
            {!isHome && (
              <Link
                href="/search"
                aria-label="Search products"
                className="flex h-10 w-10 items-center justify-center rounded-full border border-slate-200 bg-white text-orange-600 shadow-sm hover:bg-orange-50 active:scale-95 transition"
              >
                <Search size={18} />
              </Link>
            )}

            <Link
              href="/account"
              aria-label="Account Profile"
              className="flex h-10 w-10 items-center justify-center rounded-full border border-slate-200 bg-white text-orange-600 shadow-sm hover:bg-orange-50 active:scale-95 transition"
            >
              <User size={19} />
            </Link>
          </div>
        </div>

        {isHome && (
          <div className="mx-auto max-w-5xl bg-white/90 px-4 pb-3 pt-1 backdrop-blur-md">
            <SearchBar />
          </div>
        )}
      </header>

      {/* Pincode & Location Modal */}
      {modalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Delivery Location"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-xs p-4 animate-fade-in"
        >
          <div className="w-full max-w-md rounded-3xl border border-slate-200 bg-white p-6 shadow-2xl space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-lg font-black text-slate-900">Delivery Location</h3>
                <p className="text-2xs font-semibold text-slate-400">Delivered All Across Siliguri</p>
              </div>
              <button
                type="button"
                aria-label="Close location modal"
                onClick={() => {
                  setModalOpen(false);
                  setErrorMsg("");
                }}
                className="rounded-full p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 transition"
              >
                <X size={18} />
              </button>
            </div>

            <button
              type="button"
              onClick={handleAutoDetect}
              disabled={isDetecting}
              className="flex w-full items-center justify-center gap-2.5 rounded-2xl bg-gradient-to-r from-orange-500 to-amber-600 py-3.5 px-4 text-sm font-extrabold text-white shadow-md hover:from-orange-600 hover:to-amber-700 active:scale-95 transition-all disabled:opacity-75"
            >
              {isDetecting ? (
                <>
                  <Loader2 size={18} className="animate-spin" /> Detecting Location...
                </>
              ) : (
                <>
                  <Crosshair size={18} /> Auto-Detect Current Location
                </>
              )}
            </button>

            {errorMsg && (
              <p className="text-center text-xs font-semibold text-red-600 bg-red-50 p-2.5 rounded-xl border border-red-200">
                {errorMsg}
              </p>
            )}

            <div className="flex items-center gap-3">
              <div className="h-px flex-1 bg-slate-200" />
              <span className="text-2xs font-extrabold uppercase text-slate-400 tracking-wider">or enter pincode</span>
              <div className="h-px flex-1 bg-slate-200" />
            </div>

            <form onSubmit={handleManualSubmit} className="flex gap-2">
              <input
                type="text"
                inputMode="numeric"
                maxLength={6}
                placeholder="Enter 6-digit pincode"
                value={inputPin}
                onChange={(e) => setInputPin(e.target.value.replace(/\D/g, ""))}
                className="flex-1 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-sm font-bold text-slate-900 tabular-nums placeholder:text-slate-400 outline-none focus:border-orange-500 focus:bg-white transition"
              />
              <button
                type="submit"
                className="rounded-xl bg-slate-900 px-4 py-2.5 text-xs font-extrabold text-white hover:bg-slate-800 active:scale-95 transition"
              >
                Apply
              </button>
            </form>

            <div>
              <p className="mb-2 text-2xs font-extrabold uppercase tracking-wider text-slate-400">Siliguri Service Areas</p>
              <div className="grid grid-cols-2 gap-2">
                {SILIGURI_PINCODES.map((item) => (
                  <button
                    key={item.pin}
                    type="button"
                    onClick={() => handleSelectPopular(item.pin, item.area)}
                    className="flex flex-col items-start rounded-xl border border-slate-200/80 bg-slate-50 p-2.5 text-left hover:border-orange-300 hover:bg-orange-50/50 transition active:scale-95"
                  >
                    <span className="text-xs font-black text-slate-900 tabular-nums">{item.pin}</span>
                    <span className="text-2xs font-medium text-slate-500 truncate w-full">{item.area}</span>
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      <ToastHost />
    </>
  );
}
