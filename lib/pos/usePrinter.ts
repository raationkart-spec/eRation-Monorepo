"use client";

import { useState, useEffect, useCallback } from "react";
import type { ReceiptData } from "@/lib/types";
import type { ReceiptModelInput } from "@/lib/pos/receiptModel";
import { renderBrowserReceipt } from "./renderBrowserReceipt";

export type PrintableReceipt = ReceiptModelInput & { suppressDrawer?: boolean };
export type PrintResult = { success: boolean; error?: string; status?: "dialog-closed" };

declare global {
  interface Window {
    quickcartDesktop?: {
      isElectron: boolean;
      getPrinters: () => Promise<Array<{ name: string; isDefault: boolean; status?: number }>>;
      printReceipt: (receipt: ReceiptData | PrintableReceipt, printerName?: string) => Promise<{ success: boolean; error?: string }>;
      printOrderSlip?: (order: any, printerName?: string) => Promise<{ success: boolean; error?: string }>;
      getPrintQueueStatus?: () => Promise<{ queued: number; processing: boolean; failedCount: number; failedJobs: any[] }>;
      retryFailedPrints?: () => Promise<{ attempted: number; succeeded: number; remaining: number }>;
      clearFailedPrints?: () => Promise<{ success: boolean; remaining: number }>;
      testPrint: (printerName?: string) => Promise<{ success: boolean; error?: string }>;
      openDrawer?: (printerName?: string) => Promise<{ success: boolean; error?: string }>;
      printLabels?: (
        payload: {
          items: Array<{
            name: string;
            mrpPaise: number;
            pricePaise: number;
            barcode: string;
            qty?: number;
            packDate?: string;
          }>;
          template?: "38x25" | "50x25";
          lang?: "tspl" | "zpl";
        },
        printerName?: string
      ) => Promise<{ success: boolean; error?: string }>;
      getSettings?: () => Promise<{
        printerName?: string;
        paperWidth?: "58mm" | "80mm";
        terminalId?: string;
        printMode?: "escpos" | "gdi" | "html";
        labelPrinterName?: string;
        labelPrinterLang?: "tspl" | "zpl";
      }>;
      setSettings?: (settings: {
        printerName?: string;
        paperWidth?: "58mm" | "80mm";
        terminalId?: string;
        printMode?: "escpos" | "gdi" | "html";
        labelPrinterName?: string;
        labelPrinterLang?: "tspl" | "zpl";
      }) => Promise<{ success: boolean }>;
      getVersion?: () => Promise<string>;
      getUpdateStatus?: () => Promise<{ status: string; version?: string | null; error?: string | null }>;
      installUpdateNow?: () => Promise<{ success: boolean; error?: string }>;
      openCustomerDisplay?: () => Promise<{ success: boolean; alreadyOpen?: boolean; hasSecondary?: boolean; error?: string }>;
      offline?: {
        getCatalog: () => Promise<any[]>;
        searchProducts: (q: string) => Promise<any[]>;
        findByBarcode: (code: string) => Promise<{ product: any; barcode: any | null } | null>;
        queueSale: (payload: any) => Promise<{ localId: string; invoiceNumber: string }>;
        queueCashMovement: (payload: any) => Promise<{ localId: string; idempotencyKey: string; createdAtClient: string }>;
        listOutbox: () => Promise<Array<{
          seq: number;
          id: string;
          idempotencyKey: string;
          kind: "SALE" | "CASH_MOVEMENT";
          payload: any;
          status: "PENDING" | "DEAD_LETTER" | "SENT";
          attempts: number;
          nextAttemptAt: string | null;
          lastError: string | null;
          createdAt: string;
          sentAt: string | null;
        }>>;
        retryOutboxItem: (id: string) => Promise<boolean>;
        discardOutboxItem: (id: string) => Promise<boolean>;
        getOfflineSession: () => Promise<{
          terminal: any;
          shift: any;
          cashier: any;
          offlineGrant: string;
          permissions: string[];
          config: any;
          staff: any[];
          savedAt: string;
        } | null>;
        saveOfflineSession: (session: any) => Promise<boolean>;
        syncNow: () => Promise<{ online: boolean; pending: number; deadLetters: number; lastPullAt: string | null; reauthRequired?: boolean }>;
        getSyncStatus: () => Promise<{ online: boolean; pending: number; deadLetters: number; lastPullAt: string | null; reauthRequired?: boolean }>;
        listHeldBills: () => Promise<Array<{ id: string; label: string | null; payload: any; createdAt: string; updatedAt: string }>>;
        saveHeldBill: (bill: { id: string; label?: string | null; payload: any }) => Promise<any>;
        deleteHeldBill: (id: string) => Promise<boolean>;
        onSyncEvent: (cb: (event: { type: string; status?: { online: boolean; pending: number; deadLetters: number; lastPullAt: string | null; reauthRequired?: boolean }; [key: string]: any }) => void) => () => void;
      };
    };
  }
}

export function usePrinter() {
  const [isElectron, setIsElectron] = useState<boolean>(false);
  const [printers, setPrinters] = useState<Array<{ name: string; isDefault: boolean }>>([]);
  const [selectedPrinter, setSelectedPrinter] = useState<string>("");
  const [paperWidth, setPaperWidth] = useState<"58mm" | "80mm">("80mm");
  const [labelPrinterName, setLabelPrinterName] = useState<string>("");
  const [labelPrinterLang, setLabelPrinterLang] = useState<"tspl" | "zpl">("tspl");
  const [isPrinting, setIsPrinting] = useState<boolean>(false);

  useEffect(() => {
    if (typeof window !== "undefined" && window.quickcartDesktop?.isElectron) {
      setIsElectron(true);
      window.quickcartDesktop
        .getPrinters()
        .then((list) => {
          setPrinters(list);
          const def = list.find((p) => p.isDefault) || list[0];
          if (def) setSelectedPrinter(def.name);
        })
        .catch((err) => console.warn("Failed to fetch Electron printers:", err));

      if (window.quickcartDesktop.getSettings) {
        window.quickcartDesktop.getSettings().then((settings) => {
          if (settings.printerName) setSelectedPrinter(settings.printerName);
          if (settings.paperWidth) setPaperWidth(settings.paperWidth);
          if (settings.labelPrinterName) setLabelPrinterName(settings.labelPrinterName);
          if (settings.labelPrinterLang) setLabelPrinterLang(settings.labelPrinterLang);
        }).catch((err) => console.warn("Failed to load printer settings:", err));
      }
    }
  }, []);

  const handleSelectPrinter = useCallback((printerName: string) => {
    setSelectedPrinter(printerName);
    if (typeof window !== "undefined" && window.quickcartDesktop?.setSettings) {
      window.quickcartDesktop.setSettings({ printerName, paperWidth });
    }
  }, [paperWidth]);

  const handleSetPaperWidth = useCallback((width: "58mm" | "80mm") => {
    setPaperWidth(width);
    if (typeof window !== "undefined" && window.quickcartDesktop?.setSettings) {
      window.quickcartDesktop.setSettings({ printerName: selectedPrinter, paperWidth: width });
    }
  }, [selectedPrinter]);

  const handleSelectLabelPrinter = useCallback((printerName: string) => {
    setLabelPrinterName(printerName);
    if (typeof window !== "undefined" && window.quickcartDesktop?.setSettings) {
      window.quickcartDesktop.setSettings({ labelPrinterName: printerName, labelPrinterLang });
    }
  }, [labelPrinterLang]);

  const handleSetLabelPrinterLang = useCallback((lang: "tspl" | "zpl") => {
    setLabelPrinterLang(lang);
    if (typeof window !== "undefined" && window.quickcartDesktop?.setSettings) {
      window.quickcartDesktop.setSettings({ labelPrinterName, labelPrinterLang: lang });
    }
  }, [labelPrinterName]);

  const printReceipt = useCallback(
    async (receipt: ReceiptData | PrintableReceipt): Promise<PrintResult> => {
      setIsPrinting(true);
      try {
        if (window.quickcartDesktop?.isElectron) {
          return await window.quickcartDesktop.printReceipt(receipt, selectedPrinter || undefined);
        }
        const html = await renderBrowserReceipt({ ...receipt, paperWidth });
        return await new Promise<PrintResult>((resolve) => {
          const iframe = document.createElement("iframe");
          iframe.title = "Receipt printing";
          iframe.style.cssText = "position:fixed;width:0;height:0;bottom:0;border:0";
          const finish = (result: PrintResult) => {
            clearTimeout(timeout);
            iframe.remove();
            resolve(result);
          };
          const timeout = setTimeout(() => finish({ success: false, error: "Browser did not confirm a print dialog. Use Print receipt to retry." }), 20_000);
          iframe.onload = () => {
            try {
              const printWindow = iframe.contentWindow;
              if (!printWindow || typeof printWindow.print !== "function") throw new Error("Printing is unavailable");
              printWindow.addEventListener("afterprint", () => finish({ success: true, status: "dialog-closed" }), { once: true });
              printWindow.focus();
              printWindow.print();
            } catch (error) {
              finish({ success: false, error: (error as Error).message });
            }
          };
          iframe.srcdoc = html;
          document.body.appendChild(iframe);
        });
      } catch (error) {
        return { success: false, error: (error as Error).message || "Failed to print receipt" };
      } finally {
        setIsPrinting(false);
      }
    },
    [selectedPrinter, paperWidth]
  );

  return {
    isElectron,
    printers,
    selectedPrinter,
    setSelectedPrinter: handleSelectPrinter,
    paperWidth,
    setPaperWidth: handleSetPaperWidth,
    labelPrinterName,
    setLabelPrinterName: handleSelectLabelPrinter,
    labelPrinterLang,
    setLabelPrinterLang: handleSetLabelPrinterLang,
    isPrinting,
    printReceipt,
  };
}
