"use client";
import React, { useState, useEffect, useRef, useCallback } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useSession, signOut } from "next-auth/react";
import {
  Search,
  ScanBarcode,
  History,
  Maximize2,
  Minimize2,
  RefreshCw,
  AlertCircle,
  HelpCircle,
  Sparkles,
  Zap,
  Smartphone,
  PauseCircle,
  Printer,
  Monitor,
  ArrowLeft,
  LogOut,
} from "lucide-react";
import { useAuth } from "@/lib/store";
import { CartPanel, type POSCartItem } from "@/components/pos/CartPanel";
import { PaymentModal } from "@/components/pos/PaymentModal";
import { ReceiptModal } from "@/components/pos/ReceiptModal";
import { RecentOrdersDrawer } from "@/components/pos/RecentOrdersDrawer";
import {
  OnlineOrdersQueueDrawer,
  type OnlineQueueOrder,
} from "@/components/pos/OnlineOrdersQueueDrawer";
import { usePrinter } from "@/lib/pos/usePrinter";
import { useBarcodeScanner } from "@/lib/pos/useBarcodeScanner";
import { usePublishCustomerDisplay } from "@/lib/pos/customerDisplay";
import type { Product, ReceiptData, PaymentMethod } from "@/lib/types";

export default function POSPage() {
  const router = useRouter();
  const { data: session } = useSession();
  const user = useAuth((s) => s.user);
  const logout = useAuth((s) => s.logout);
  const role = user?.role || (session?.user as any)?.role;

  const [products, setProducts] = useState<Product[]>([]);
  const [searchQuery, setSearchQuery] = useState("");
  const [isSearching, setIsSearching] = useState(false);
  const [cartItems, setCartItems] = useState<POSCartItem[]>([]);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);

  // Focus / Workstation Mode
  const [isFocusMode, setIsFocusMode] = useState(false);

  // Modals & Drawers
  const [isPaymentOpen, setIsPaymentOpen] = useState(false);
  const [isProcessingOrder, setIsProcessingOrder] = useState(false);
  const [activeReceipt, setActiveReceipt] = useState<ReceiptData | null>(null);
  const [isReceiptModalOpen, setIsReceiptModalOpen] = useState(false);
  const [isRecentDrawerOpen, setIsRecentDrawerOpen] = useState(false);
  const [isOnlineQueueOpen, setIsOnlineQueueOpen] = useState(false);
  const [onlineQueueOrders, setOnlineQueueOrders] = useState<OnlineQueueOrder[]>([]);
  const [onlinePendingCount, setOnlinePendingCount] = useState(0);
  const [canAcceptOnline, setCanAcceptOnline] = useState(false);
  const [isHelpOpen, setIsHelpOpen] = useState(false);
  const [isCatalogMaximized, setIsCatalogMaximized] = useState(false);
  const [heldCart, setHeldCart] = useState<POSCartItem[] | null>(null);
  const [failedPrintCount, setFailedPrintCount] = useState(0);
  const [webUpdateAvailable, setWebUpdateAvailable] = useState(false);
  const [desktopUpdateVersion, setDesktopUpdateVersion] = useState<string | null>(null);
  const initialBuildIdRef = useRef<string | null>(null);

  // Local Catalog Cache (zero-Redis 10k+/day optimization: <1ms local USB barcode scans)
  const catalogCacheRef = useRef<Product[]>([]);
  const barcodeIndexRef = useRef<Map<string, Product>>(new Map());
  const [cacheReady, setCacheReady] = useState(false);

  const rebuildBarcodeIndex = useCallback((list: Product[]) => {
    const map = new Map<string, Product>();
    for (const p of list) {
      if (p.barcode) map.set(p.barcode.trim().toLowerCase(), p);
      if (p.itemCode) map.set(p.itemCode.trim().toLowerCase(), p);
    }
    barcodeIndexRef.current = map;
  }, []);

  // Active Idempotency Key for current sale
  const [activeIdempotencyKey, setActiveIdempotencyKey] = useState<string>(() => generateKey());

  // Printer Hook
  const {
    printReceipt,
    isPrinting,
    isElectron,
    printers,
    selectedPrinter,
    setSelectedPrinter,
    labelPrinterName,
    setLabelPrinterName,
  } = usePrinter();

  const searchInputRef = useRef<HTMLInputElement>(null);

  function generateKey() {
    return `pos_${Date.now()}_${Math.random().toString(36).substring(2, 9)}`;
  }

  // Focus search bar
  const focusSearch = useCallback(() => {
    setTimeout(() => {
      searchInputRef.current?.focus();
      searchInputRef.current?.select();
    }, 50);
  }, []);

  // Sync full lightweight POS catalog into local memory (on boot + every 5 minutes)
  const syncCatalogCache = useCallback(async () => {
    setIsSearching(true);
    try {
      const list: Array<Product & { sortOrder: number }> = [];
      let cursor: string | null = null;
      do {
        const params = new URLSearchParams({ all: "true" });
        if (cursor) params.set("cursor", cursor);
        const res = await fetch(`/api/admin/pos/products?${params}`);
        if (!res.ok) throw new Error(`Catalog sync failed (HTTP ${res.status})`);
        const page = await res.json();
        list.push(...page.products);
        cursor = page.nextCursor;
      } while (cursor);

      list.sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name));
      catalogCacheRef.current = list;
      rebuildBarcodeIndex(list);
      setCacheReady(true);
      setProducts(list.slice(0, 60));
    } catch (e: any) {
      console.error("Failed to sync POS catalog cache:", e);
    } finally {
      setIsSearching(false);
    }
  }, [rebuildBarcodeIndex]);

  // Fast local filter over cached catalog (<2ms, 0 API calls); falls back to server only if cache is empty
  const fetchProducts = useCallback(
    async (q = "") => {
      const trimmed = q.trim().toLowerCase();
      if (catalogCacheRef.current.length > 0) {
        if (!trimmed) {
          setProducts(catalogCacheRef.current.slice(0, 60));
          return;
        }
        const exact = barcodeIndexRef.current.get(trimmed);
        if (exact) {
          setProducts([exact]);
          return;
        }
        const filtered = catalogCacheRef.current
          .filter(
            (p) =>
              p.name.toLowerCase().includes(trimmed) ||
              (p.barcode && p.barcode.toLowerCase().includes(trimmed)) ||
              (p.itemCode && p.itemCode.toLowerCase().includes(trimmed)) ||
              (p.slug && p.slug.toLowerCase().includes(trimmed))
          )
          .slice(0, 60);
        setProducts(filtered);
        return;
      }

      setIsSearching(true);
      try {
        const url = trimmed
          ? `/api/admin/pos/products?q=${encodeURIComponent(trimmed)}`
          : `/api/admin/pos/products?limit=60`;
        const res = await fetch(url);
        if (res.ok) {
          const data = await res.json();
          setProducts(data.products || []);
        }
      } catch (e: any) {
        console.error("Failed to fetch POS products:", e);
      } finally {
        setIsSearching(false);
      }
    },
    []
  );

  useEffect(() => {
    syncCatalogCache();
    focusSearch();
    const bgSync = setInterval(syncCatalogCache, 5 * 60 * 1000);
    return () => clearInterval(bgSync);
  }, [syncCatalogCache, focusSearch]);

  // Refresh Electron failed-print count (paper-out recovery badge)
  const refreshPrintQueueStatus = useCallback(async () => {
    if (typeof window !== "undefined" && window.quickcartDesktop?.getPrintQueueStatus) {
      try {
        const status = await window.quickcartDesktop.getPrintQueueStatus();
        setFailedPrintCount(status?.failedCount || 0);
      } catch {
        // ignore
      }
    }
  }, []);

  useEffect(() => {
    if (isElectron) {
      refreshPrintQueueStatus();
    }
  }, [isElectron, refreshPrintQueueStatus]);

  // Poll /api/health every 10 minutes to detect new Vercel POS web deployments
  useEffect(() => {
    let active = true;
    const checkBuild = async () => {
      try {
        const res = await fetch("/api/health", { cache: "no-store" });
        if (!res.ok || !active) return;
        const data = await res.json();
        const bid = typeof data?.buildId === "string" ? data.buildId : null;
        if (!bid || bid === "dev") return;
        if (!initialBuildIdRef.current) {
          initialBuildIdRef.current = bid;
        } else if (initialBuildIdRef.current !== bid) {
          setWebUpdateAvailable(true);
        }
      } catch {
        // ignore transient offline checks
      }
      if (typeof window !== "undefined" && window.quickcartDesktop?.getUpdateStatus) {
        try {
          const upd = await window.quickcartDesktop.getUpdateStatus();
          if (active && upd?.status === "downloaded" && upd.version) {
            setDesktopUpdateVersion(upd.version);
          }
        } catch {
          // ignore
        }
      }
    };
    checkBuild();
    const timer = setInterval(checkBuild, 10 * 60 * 1000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, []);

  // Instant local search (no network debounce needed when cache is warm)
  useEffect(() => {
    const delay = cacheReady ? 40 : 200;
    const timer = setTimeout(() => {
      fetchProducts(searchQuery.trim());
    }, delay);
    return () => clearTimeout(timer);
  }, [searchQuery, cacheReady, fetchProducts]);

  // Hold / Park current cart (F6) for busy rush-hour queues
  const handleToggleHoldCart = useCallback(() => {
    if (cartItems.length > 0 && !heldCart) {
      setHeldCart(cartItems);
      setCartItems([]);
      setActiveIdempotencyKey(generateKey());
      focusSearch();
    } else if (heldCart) {
      const prevHeld = heldCart;
      setHeldCart(cartItems.length > 0 ? cartItems : null);
      setCartItems(prevHeld);
      setActiveIdempotencyKey(generateKey());
      focusSearch();
    }
  }, [cartItems, heldCart, focusSearch]);

  // Global Keyboard Shortcuts
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      // Don't intercept if an input is active (unless it's hotkey like F9 or Escape)
      if (e.key === "F9" || (e.ctrlKey && e.key === "Enter")) {
        e.preventDefault();
        if (cartItems.length > 0 && !isPaymentOpen) {
          setIsPaymentOpen(true);
        }
      } else if (e.key === "F2") {
        e.preventDefault();
        focusSearch();
      } else if (e.key === "F6") {
        e.preventDefault();
        handleToggleHoldCart();
      } else if (e.key === "Escape") {
        if (!isPaymentOpen && !isReceiptModalOpen && !isRecentDrawerOpen && !isHelpOpen) {
          if (searchQuery) {
            setSearchQuery("");
            focusSearch();
          }
        }
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [cartItems.length, isPaymentOpen, isReceiptModalOpen, isRecentDrawerOpen, isHelpOpen, searchQuery, focusSearch, handleToggleHoldCart]);

  // Add product to cart
  const handleAddToCart = (product: Product) => {
    setErrorBanner(null);
    if (product.stockQty <= 0) {
      setErrorBanner(`"${product.name}" is currently out of stock`);
      return;
    }

    setCartItems((prev) => {
      const existing = prev.find((item) => item.product.id === product.id);
      if (existing) {
        if (existing.quantity >= product.stockQty) {
          setErrorBanner(`Cannot add more than available stock (${product.stockQty}) for "${product.name}"`);
          return prev;
        }
        return prev.map((item) =>
          item.product.id === product.id
            ? { ...item, quantity: item.quantity + 1 }
            : item
        );
      }
      return [...prev, { product, quantity: 1 }];
    });

    // Clear search and refocus for next item
    if (searchQuery) {
      setSearchQuery("");
      focusSearch();
    }
  };

  // Update item quantity in cart
  const handleUpdateQty = (productId: string, quantity: number) => {
    setErrorBanner(null);
    if (quantity <= 0) {
      handleRemoveItem(productId);
      return;
    }

    setCartItems((prev) =>
      prev.map((item) => {
        if (item.product.id === productId) {
          if (quantity > item.product.stockQty) {
            setErrorBanner(`Available stock for "${item.product.name}" is ${item.product.stockQty}`);
            return { ...item, quantity: item.product.stockQty };
          }
          return { ...item, quantity };
        }
        return item;
      })
    );
  };

  // Remove item from cart
  const handleRemoveItem = (productId: string) => {
    setCartItems((prev) => prev.filter((item) => item.product.id !== productId));
  };

  // Clear entire cart
  const handleClearCart = () => {
    setCartItems([]);
    setErrorBanner(null);
    focusSearch();
  };

  // Calculate Subtotal (paise)
  const subtotal = cartItems.reduce(
    (acc, item) => acc + item.product.price * item.quantity,
    0
  );

  // [P2-C4] Sync live cart & payment state to customer-facing display
  usePublishCustomerDisplay(cartItems, { isPaymentOpen, isReceiptModalOpen, activeReceipt, subtotal });

  // Checkout submission
  const handleConfirmPayment = async (paymentData: {
    method: PaymentMethod;
    amount: number;
    tendered?: number;
    reference?: string;
    customerName?: string;
    customerPhone?: string;
    notes?: string;
  }) => {
    setIsProcessingOrder(true);
    setErrorBanner(null);

    try {
      const payload = {
        idempotencyKey: activeIdempotencyKey,
        items: cartItems.map((item) => ({
          productId: item.product.id,
          quantity: item.quantity,
        })),
        payment: {
          method: paymentData.method,
          amount: paymentData.amount,
          tendered: paymentData.tendered,
          reference: paymentData.reference,
        },
        customer: {
          name: paymentData.customerName,
          phone: paymentData.customerPhone,
        },
        notes: paymentData.notes,
      };

      const res = await fetch("/api/admin/pos/orders", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": activeIdempotencyKey,
        },
        body: JSON.stringify(payload),
      });

      const data = await res.json();

      if (!res.ok) {
        throw new Error(data.error || "Failed to complete POS order");
      }

      // Success!
      setIsPaymentOpen(false);
      setCartItems([]);
      setActiveReceipt(data.receipt);
      setIsReceiptModalOpen(true);

      // Auto-trigger printing in background (serialized FIFO queue in Electron)
      printReceipt(data.receipt)
        .then((res) => {
          if (res && !res.success && res.error) {
            setErrorBanner(`Print failed (${res.error}). Check printer selection or click Retry Prints.`);
          }
          refreshPrintQueueStatus();
        })
        .catch((e) => {
          console.warn("Auto-print error:", e);
          setErrorBanner(`Print failed: ${e?.message || "Unknown printer error"}`);
          refreshPrintQueueStatus();
        });

      // Optimistically update local catalog cache stock (0 extra cloud API calls per sale!)
      const soldMap = new Map<string, number>();
      for (const item of cartItems) {
        soldMap.set(item.product.id, (soldMap.get(item.product.id) || 0) + item.quantity);
      }
      if (catalogCacheRef.current.length > 0) {
        catalogCacheRef.current = catalogCacheRef.current.map((p) => {
          const sold = soldMap.get(p.id);
          return sold ? { ...p, stockQty: Math.max(0, p.stockQty - sold) } : p;
        });
        rebuildBarcodeIndex(catalogCacheRef.current);
      }
      setProducts((prev) =>
        prev.map((p) => {
          const sold = soldMap.get(p.id);
          return sold ? { ...p, stockQty: Math.max(0, p.stockQty - sold) } : p;
        })
      );

      // Generate a new fresh idempotency key for next sale
      setActiveIdempotencyKey(generateKey());
    } catch (err: any) {
      setErrorBanner(err.message || "Failed to process sale");
    } finally {
      setIsProcessingOrder(false);
    }
  };

  // Fetch Incoming Online Orders Queue (poll every 12s)
  const fetchOnlineQueue = useCallback(async () => {
    try {
      const res = await fetch("/api/admin/pos/online-queue");
      if (res.ok) {
        const data = await res.json();
        setOnlineQueueOrders(data.orders || []);
        setOnlinePendingCount(data.pendingCount || 0);
        setCanAcceptOnline(Boolean(data.canAcceptAndPrint));
      }
    } catch {
      // ignore transient polling failure
    }
  }, []);

  useEffect(() => {
    fetchOnlineQueue();
    const timer = setInterval(fetchOnlineQueue, 12000);
    return () => clearInterval(timer);
  }, [fetchOnlineQueue]);

  // Global USB HID Barcode Scanner (O(1) <1ms local cache hit; falls back to server only on miss)
  useBarcodeScanner({
    enabled: !isPaymentOpen && !isReceiptModalOpen && !isOnlineQueueOpen,
    onScan: async (code) => {
      const localMatch = barcodeIndexRef.current.get(code.trim().toLowerCase());
      if (localMatch) {
        handleAddToCart(localMatch);
        return;
      }
      try {
        const res = await fetch(`/api/admin/pos/products?q=${encodeURIComponent(code)}&limit=5`);
        if (!res.ok) return;
        const data = await res.json();
        const list: Product[] = data.products || [];
        const match =
          list.find(
            (p) =>
              p.barcode === code ||
              p.itemCode?.toLowerCase() === code.toLowerCase()
          ) || (list.length === 1 ? list[0] : null);
        if (match) {
          handleAddToCart(match);
        } else {
          setErrorBanner(`No active product found for scanned barcode "${code}"`);
        }
      } catch {
        setErrorBanner(`Failed to look up barcode "${code}"`);
      }
    },
  });

  // Handle Barcode scanner Enter press in search box
  const handleSearchKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter" && products.length > 0) {
      e.preventDefault();
      // If exact barcode match or single result, immediately add it to cart!
      const exactMatch = products.find(
        (p) =>
          p.barcode === searchQuery.trim() ||
          p.itemCode?.toLowerCase() === searchQuery.trim().toLowerCase()
      );
      if (exactMatch) {
        handleAddToCart(exactMatch);
      } else if (products.length === 1) {
        handleAddToCart(products[0]);
      }
    }
  };

  return (
    <div
      className={`h-full overflow-hidden bg-slate-100 flex flex-col font-sans transition-all ${
        isFocusMode ? "fixed inset-0 z-50" : ""
      }`}
    >
      {/* POS Top Bar */}
      <header className="bg-slate-900 text-white px-4 sm:px-5 py-3 border-b border-slate-800 flex items-center justify-between gap-3 shrink-0 shadow-md">
        <div className="flex items-center gap-3 min-w-0">
          {(role === "ADMIN" || role === "MANAGER") && (
            <Link
              href="/admin"
              className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-bold border border-slate-700 transition shrink-0"
              title="Back to Admin Portal"
            >
              <ArrowLeft size={14} />
              <span className="hidden sm:inline">Admin</span>
            </Link>
          )}
          <img
            src="/semart-logo.png"
            alt="Semart"
            className="h-9 w-9 rounded-xl bg-white p-1 object-contain shadow-sm"
          />
          <div>
            <div className="flex items-center gap-2">
              <span className="text-sm font-extrabold tracking-tight">Semart POS</span>
              <span className="text-3xs font-bold bg-orange-500/20 text-orange-400 border border-orange-500/30 px-1.5 py-0.5 rounded">
                COUNTER 1
              </span>
              <span className="text-3xs font-bold bg-emerald-500/20 text-emerald-400 border border-emerald-500/30 px-1.5 py-0.5 rounded flex items-center gap-1">
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse"></span>
                ONLINE
              </span>
            </div>
            <p className="text-3xs text-slate-400">
              Siliguri Dark Store • Atomic Shared Inventory
            </p>
          </div>
        </div>

        {/* Center / Electron & Printer Badge */}
        <div className="hidden lg:flex items-center gap-2 text-2xs text-slate-300 bg-slate-800/80 px-3 py-1.5 rounded-lg border border-slate-700">
          <span>Printer:</span>
          {isElectron ? (
            <>
              <select
                value={selectedPrinter}
                onChange={(e) => setSelectedPrinter(e.target.value)}
                className="bg-transparent border-0 text-orange-400 font-bold p-0 text-2xs focus:ring-0 cursor-pointer max-w-[190px] truncate"
              >
                {printers.map((p) => (
                  <option key={p.name} value={p.name} className="bg-slate-900 text-white">
                    {p.name} {p.isDefault ? "(Default)" : ""}
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={async () => {
                  if (window.quickcartDesktop?.testPrint) {
                    const res = await window.quickcartDesktop.testPrint(selectedPrinter || undefined);
                    if (!res?.success) {
                      setErrorBanner(
                        `Test print failed on "${selectedPrinter || "Default"}": ${res?.error || "Unknown error"}`
                      );
                    }
                    await refreshPrintQueueStatus();
                  }
                }}
                className="ml-1 px-2 py-0.5 rounded bg-slate-700 hover:bg-slate-600 text-white text-3xs font-bold transition"
                title="Send test print to selected printer"
              >
                Test
              </button>
              <span className="ml-2 pl-2 border-l border-slate-700 text-slate-400">Label:</span>
              <select
                value={labelPrinterName}
                onChange={(e) => setLabelPrinterName(e.target.value)}
                className="bg-transparent border-0 text-amber-300 font-bold p-0 text-2xs focus:ring-0 cursor-pointer max-w-[140px] truncate"
                title="Select label printer (TSPL/ZPL)"
              >
                <option value="" className="bg-slate-900 text-white">
                  Same as receipt
                </option>
                {printers.map((p) => (
                  <option key={p.name} value={p.name} className="bg-slate-900 text-white">
                    {p.name}
                  </option>
                ))}
              </select>
            </>
          ) : (
            <span className="text-amber-400 font-bold">Browser Fallback (80mm)</span>
          )}
        </div>

        {/* Right Tools */}
        <div className="flex items-center gap-2">
          {desktopUpdateVersion && isElectron && (
            <button
              type="button"
              disabled={cartItems.length > 0}
              onClick={async () => {
                if (cartItems.length > 0) return;
                if (window.quickcartDesktop?.installUpdateNow) {
                  const res = await window.quickcartDesktop.installUpdateNow();
                  if (!res?.success && res?.error) {
                    setErrorBanner(res.error);
                  }
                }
              }}
              className="flex items-center gap-1.5 px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-bold rounded-lg shadow-sm transition"
              title={
                cartItems.length > 0
                  ? "Finish current cart before restarting to apply desktop update"
                  : `Restart POS to install v${desktopUpdateVersion}`
              }
            >
              <RefreshCw size={14} />
              <span>Install v{desktopUpdateVersion}</span>
            </button>
          )}

          {webUpdateAvailable && !desktopUpdateVersion && (
            <button
              type="button"
              disabled={cartItems.length > 0}
              onClick={() => {
                if (cartItems.length === 0) window.location.reload();
              }}
              className="flex items-center gap-1.5 px-3 py-1.5 bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-xs font-bold rounded-lg shadow-sm transition"
              title={
                cartItems.length > 0
                  ? "Finish current cart before reloading POS update"
                  : "New POS web update ready — click to reload"
              }
            >
              <RefreshCw size={14} />
              <span>POS Update Ready</span>
            </button>
          )}

          {failedPrintCount > 0 && isElectron && (
            <button
              type="button"
              onClick={async () => {
                if (window.quickcartDesktop?.retryFailedPrints) {
                  await window.quickcartDesktop.retryFailedPrints();
                  await refreshPrintQueueStatus();
                }
              }}
              className="flex items-center gap-1.5 px-3 py-1.5 bg-red-600 hover:bg-red-700 text-white text-xs font-bold rounded-lg shadow-sm transition"
              title="Retry thermal receipts that failed (e.g. paper roll ran out)"
            >
              <Printer size={14} />
              <span>Retry Prints ({failedPrintCount})</span>
            </button>
          )}

          {/* [P2-C4] Open customer-facing second display */}
          <button
            type="button"
            onClick={() => {
              if (isElectron && window.quickcartDesktop?.openCustomerDisplay) {
                window.quickcartDesktop.openCustomerDisplay();
              } else {
                window.open("/pos/display", "semart-pos-display", "noopener");
              }
            }}
            className="flex items-center gap-1.5 px-3 py-1.5 bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-bold rounded-lg border border-slate-700 transition"
            title="Open customer-facing display"
          >
            <Monitor size={15} />
            <span className="hidden xl:inline">Customer Display</span>
          </button>

          {(cartItems.length > 0 || heldCart) && (
            <button
              type="button"
              onClick={handleToggleHoldCart}
              className={`flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold rounded-lg border transition ${
                heldCart
                  ? "bg-amber-500 hover:bg-amber-600 text-white border-amber-400"
                  : "bg-slate-800 hover:bg-slate-700 text-slate-200 border-slate-700"
              }`}
              title="Park current cart or resume held cart (F6)"
            >
              <PauseCircle size={15} />
              <span className="hidden sm:inline">
                {heldCart ? `Resume (${heldCart.length})` : "Hold Cart"}
              </span>
            </button>
          )}

          <button
            type="button"
            onClick={() => {
              fetchOnlineQueue();
              setIsOnlineQueueOpen(true);
            }}
            className="relative flex items-center gap-1.5 px-3 py-1.5 bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-bold rounded-lg border border-slate-700 transition"
          >
            <Smartphone size={15} className="text-orange-400" />
            <span className="hidden sm:inline">App Orders</span>
            {onlinePendingCount > 0 && (
              <span className="ml-0.5 inline-flex items-center justify-center rounded-full bg-orange-500 px-1.5 py-0.5 text-3xs font-black text-white">
                {onlinePendingCount}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => setIsRecentDrawerOpen(true)}
            className="flex items-center gap-1.5 px-3 py-1.5 bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-bold rounded-lg border border-slate-700 transition"
          >
            <History size={15} />
            <span className="hidden sm:inline">Recent Orders</span>
          </button>

          <button
            type="button"
            onClick={() => setIsHelpOpen(true)}
            className="p-1.5 text-slate-400 hover:text-white rounded-lg hover:bg-slate-800 transition"
            title="Shortcuts Guide"
          >
            <HelpCircle size={18} />
          </button>

          <button
            type="button"
            onClick={() => setIsFocusMode(!isFocusMode)}
            className="p-1.5 text-slate-400 hover:text-white rounded-lg hover:bg-slate-800 transition"
            title={isFocusMode ? "Exit Fullscreen" : "Fullscreen Focus Mode"}
          >
            {isFocusMode ? <Minimize2 size={18} /> : <Maximize2 size={18} />}
          </button>

          {role === "CASHIER" && (
            <button
              type="button"
              onClick={async () => {
                logout();
                await signOut({ redirect: false });
                router.replace("/admin/login");
              }}
              className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-red-600/90 text-red-400 hover:text-white text-xs font-bold border border-slate-700 transition"
              title="Log out"
            >
              <LogOut size={14} />
              <span className="hidden sm:inline">Log out</span>
            </button>
          )}
        </div>
      </header>

      {/* Error Alert Banner */}
      {errorBanner && (
        <div className="bg-red-50 border-b border-red-200 px-6 py-2.5 flex items-center justify-between text-xs text-red-700 font-semibold animate-shake">
          <div className="flex items-center gap-2">
            <AlertCircle size={16} className="text-red-600 shrink-0" />
            <span>{errorBanner}</span>
          </div>
          <button
            onClick={() => setErrorBanner(null)}
            className="text-red-500 hover:text-red-800 text-2xs uppercase tracking-wider font-extrabold"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Top Cart Summary Bar (visible when Item Catalog is Maximized) */}
      {isCatalogMaximized && (
        <div className="mx-4 mt-3 rounded-xl bg-slate-900 text-white px-4 py-2.5 flex flex-wrap items-center justify-between gap-3 shadow-md shrink-0">
          <div className="flex items-center gap-3">
            <span className="text-xs font-extrabold uppercase tracking-wider text-orange-400">
              Active Cart
            </span>
            <span className="text-sm font-black">
              {cartItems.reduce((sum, item) => sum + item.quantity, 0)} items · ₹{(subtotal / 100).toFixed(2)}
            </span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setIsCatalogMaximized(false)}
              className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-bold flex items-center gap-1.5 transition"
            >
              <Minimize2 size={14} /> Show Full Cart
            </button>
            <button
              type="button"
              disabled={cartItems.length === 0}
              onClick={() => setIsPaymentOpen(true)}
              className="px-3.5 py-1.5 rounded-lg bg-orange-500 hover:bg-orange-600 disabled:opacity-40 text-xs font-extrabold transition"
            >
              Checkout (F9) →
            </button>
          </div>
        </div>
      )}

      {/* Main Workspace */}
      <div className="flex-1 flex flex-col-reverse lg:flex-row gap-3 lg:gap-4 p-3 lg:p-4 min-h-0 overflow-y-auto lg:overflow-hidden">
        {/* Left Column: Product Search & Catalog (60% or 100% when maximized) */}
        <div className="flex-1 flex flex-col min-w-0 min-h-[360px] lg:min-h-0 bg-white rounded-xl shadow-xs border border-slate-200 overflow-hidden">
          {/* Search Header */}
          <div className="p-3.5 border-b border-slate-100 flex items-center gap-2.5 bg-slate-50/70">
            <div className="relative flex-1">
              <Search
                size={18}
                className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400"
              />
              <input
                ref={searchInputRef}
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                onKeyDown={handleSearchKeyDown}
                placeholder="Scan barcode or type name / item code (F2)..."
                className="w-full pl-10 pr-10 py-2.5 bg-white border border-slate-300 rounded-xl text-xs font-semibold text-slate-900 placeholder:text-slate-400 focus:border-orange-500 focus:ring-2 focus:ring-orange-200 outline-none transition"
              />
              {isSearching ? (
                <RefreshCw
                  size={16}
                  className="absolute right-3.5 top-1/2 -translate-y-1/2 text-slate-400 animate-spin"
                />
              ) : (
                <ScanBarcode
                  size={18}
                  className="absolute right-3.5 top-1/2 -translate-y-1/2 text-slate-400"
                />
              )}
            </div>

            <button
              type="button"
              onClick={() => fetchProducts(searchQuery.trim())}
              className="p-2.5 bg-slate-100 hover:bg-slate-200 text-slate-600 rounded-xl transition"
              title="Refresh Catalog"
            >
              <RefreshCw size={16} />
            </button>

            <button
              type="button"
              onClick={() => setIsCatalogMaximized((prev) => !prev)}
              className={`px-3 py-2.5 rounded-xl text-xs font-bold flex items-center gap-1.5 transition ${
                isCatalogMaximized
                  ? "bg-orange-500 text-white hover:bg-orange-600"
                  : "bg-slate-100 hover:bg-slate-200 text-slate-700"
              }`}
              title={isCatalogMaximized ? "Restore Cart Panel" : "Maximize Item Picker"}
            >
              {isCatalogMaximized ? <Minimize2 size={15} /> : <Maximize2 size={15} />}
              <span className="hidden sm:inline">
                {isCatalogMaximized ? "Show Cart" : "Maximize Items"}
              </span>
            </button>
          </div>

          {/* Product Grid */}
          <div className="flex-1 overflow-y-auto p-3.5">
            {products.length === 0 ? (
              <div className="h-full flex flex-col items-center justify-center text-center p-8 text-slate-400">
                <Search size={40} className="mb-2 stroke-1 text-slate-300" />
                <p className="text-sm font-semibold text-slate-600">No products found</p>
                <p className="text-xs text-slate-400 mt-1">
                  Try searching with a different keyword or barcode
                </p>
              </div>
            ) : (
              <div
                className={`grid gap-2.5 ${
                  isCatalogMaximized
                    ? "grid-cols-2 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-6"
                    : "grid-cols-2 sm:grid-cols-3 md:grid-cols-3 xl:grid-cols-4"
                }`}
              >
                {products.map((p) => {
                  const isOutOfStock = p.stockQty <= 0;
                  const isLowStock = p.stockQty > 0 && p.stockQty <= 5;

                  return (
                    <button
                      key={p.id}
                      type="button"
                      disabled={isOutOfStock}
                      onClick={() => handleAddToCart(p)}
                      className={`text-left p-2.5 rounded-xl border transition flex flex-col justify-between group active:scale-[0.98] ${
                        isOutOfStock
                          ? "bg-slate-50 border-slate-200 opacity-60 cursor-not-allowed"
                          : "bg-white border-slate-200 hover:border-orange-400 hover:shadow-sm"
                      }`}
                    >
                      <div className="space-y-2 w-full">
                        <div className="flex items-center justify-between gap-2">
                          <span className="h-9 w-9 shrink-0 flex items-center justify-center text-lg bg-slate-50 border border-slate-100 rounded-lg overflow-hidden group-hover:scale-105 transition">
                            {p.imageUrl ? (
                              <img
                                src={p.imageUrl}
                                alt={p.name}
                                className="h-full w-full object-cover"
                              />
                            ) : (
                              p.emoji || "📦"
                            )}
                          </span>
                          <span
                            className={`whitespace-nowrap shrink-0 text-[10px] leading-none font-bold px-2 py-1 rounded-full ${
                              isOutOfStock
                                ? "bg-red-100 text-red-700"
                                : isLowStock
                                ? "bg-amber-100 text-amber-700"
                                : "bg-emerald-100 text-emerald-700"
                            }`}
                          >
                            {isOutOfStock
                              ? "Out of stock"
                              : `${p.stockQty} in stock`}
                          </span>
                        </div>

                        <div>
                          <h4 className="text-xs font-bold text-slate-800 line-clamp-2 leading-snug">
                            {p.name}
                          </h4>
                          <span className="text-[11px] text-slate-400 font-medium">
                            {p.unit}
                          </span>
                        </div>
                      </div>

                      <div className="pt-2 mt-2 border-t border-slate-100 flex flex-col items-start gap-0.5 w-full">
                        <div className="flex items-baseline gap-1.5">
                          <span className="text-sm font-black text-slate-900">
                            ₹{(p.price / 100).toFixed(0)}
                          </span>
                          {p.mrp > p.price && (
                            <span className="text-[11px] text-slate-400 line-through">
                              ₹{(p.mrp / 100).toFixed(0)}
                            </span>
                          )}
                        </div>

                        {p.barcode && (
                          <span className="block w-full text-left text-[10px] font-mono text-slate-400 truncate">
                            {p.barcode}
                          </span>
                        )}
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        {/* Right Column: Active Cart & Checkout (hidden when catalog is maximized) */}
        {!isCatalogMaximized && (
          <div className="w-full lg:w-[360px] xl:w-[420px] shrink-0 lg:h-full flex flex-col min-h-0">
            <CartPanel
              items={cartItems}
              onUpdateQty={handleUpdateQty}
              onRemoveItem={handleRemoveItem}
              onClearCart={handleClearCart}
              onOpenPayment={() => setIsPaymentOpen(true)}
              subtotal={subtotal}
            />
          </div>
        )}
      </div>

      {/* Payment Modal */}
      <PaymentModal
        isOpen={isPaymentOpen}
        onClose={() => setIsPaymentOpen(false)}
        subtotal={subtotal}
        onConfirm={handleConfirmPayment}
        isProcessing={isProcessingOrder}
      />

      {/* Receipt Modal */}
      <ReceiptModal
        isOpen={isReceiptModalOpen}
        onClose={() => {
          setIsReceiptModalOpen(false);
          setActiveReceipt(null);
          focusSearch();
        }}
        receipt={activeReceipt}
        onPrint={async () => {
          if (activeReceipt) {
            await printReceipt(activeReceipt);
          }
        }}
        isPrinting={isPrinting}
      />

      {/* Recent Orders Drawer */}
      <RecentOrdersDrawer
        isOpen={isRecentDrawerOpen}
        onClose={() => setIsRecentDrawerOpen(false)}
        onReprintReceipt={(receipt) => {
          setIsRecentDrawerOpen(false);
          setActiveReceipt(receipt);
          setIsReceiptModalOpen(true);
          printReceipt(receipt).catch(() => {});
        }}
      />

      {/* Incoming Online Orders Queue Drawer (Accept & Print 80mm RETSOL) */}
      <OnlineOrdersQueueDrawer
        open={isOnlineQueueOpen}
        onClose={() => setIsOnlineQueueOpen(false)}
        orders={onlineQueueOrders}
        canAcceptAndPrint={canAcceptOnline}
        onRefresh={() => {
          fetchOnlineQueue();
          fetchProducts(searchQuery.trim());
        }}
        paperWidth="80mm"
      />

      {/* Keyboard Shortcuts Helper Modal */}
      {isHelpOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-xs p-4 animate-fade-in">
          <div className="bg-white w-full max-w-sm rounded-2xl shadow-xl border border-slate-200 p-5 space-y-4">
            <div className="flex items-center justify-between pb-2 border-b border-slate-100">
              <h3 className="text-sm font-extrabold text-slate-800">Keyboard Shortcuts</h3>
              <button
                type="button"
                onClick={() => setIsHelpOpen(false)}
                className="text-slate-400 hover:text-slate-600 text-xs font-bold"
              >
                ✕
              </button>
            </div>

            <div className="space-y-2 text-xs">
              <div className="flex justify-between py-1 border-b border-slate-50">
                <span className="text-slate-600">Focus Product Search</span>
                <kbd className="px-2 py-0.5 bg-slate-100 rounded font-mono font-bold text-slate-800">F2</kbd>
              </div>
              <div className="flex justify-between py-1 border-b border-slate-50">
                <span className="text-slate-600">Complete / Open Payment</span>
                <kbd className="px-2 py-0.5 bg-slate-100 rounded font-mono font-bold text-slate-800">F9 / Ctrl+Enter</kbd>
              </div>
              <div className="flex justify-between py-1 border-b border-slate-50">
                <span className="text-slate-600">Scan Barcode & Add</span>
                <kbd className="px-2 py-0.5 bg-slate-100 rounded font-mono font-bold text-slate-800">Enter in Search</kbd>
              </div>
              <div className="flex justify-between py-1 border-b border-slate-50">
                <span className="text-slate-600">Dismiss / Close Modal</span>
                <kbd className="px-2 py-0.5 bg-slate-100 rounded font-mono font-bold text-slate-800">Esc</kbd>
              </div>
              <div className="flex justify-between py-1">
                <span className="text-slate-600">Next Sale</span>
                <kbd className="px-2 py-0.5 bg-slate-100 rounded font-mono font-bold text-slate-800">Enter on Receipt</kbd>
              </div>
            </div>

            <button
              type="button"
              onClick={() => setIsHelpOpen(false)}
              className="w-full py-2 bg-slate-900 text-white rounded-xl text-xs font-bold"
            >
              Got it
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
