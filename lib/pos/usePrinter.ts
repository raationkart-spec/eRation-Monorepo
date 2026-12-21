"use client";

import { useState, useEffect, useCallback } from "react";
import type { ReceiptData } from "@/lib/types";
import { generateThermalReceiptHtml } from "@/lib/pos/receiptFormatter";

declare global {
  interface Window {
    quickcartDesktop?: {
      isElectron: boolean;
      getPrinters: () => Promise<Array<{ name: string; isDefault: boolean; status?: number }>>;
      printReceipt: (receipt: ReceiptData, printerName?: string) => Promise<{ success: boolean; error?: string }>;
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
    async (receipt: ReceiptData): Promise<{ success: boolean; error?: string }> => {
      setIsPrinting(true);
      try {
        // 1. Electron Native Silent Printing Path
        if (typeof window !== "undefined" && window.quickcartDesktop?.isElectron) {
          const res = await window.quickcartDesktop.printReceipt(receipt, selectedPrinter || undefined);
          return res;
        }

        // 2. Browser Fallback: Hidden iframe with safe @media print CSS
        return new Promise<{ success: boolean; error?: string }>((resolve) => {
          try {
            const iframe = document.createElement("iframe");
            iframe.style.position = "fixed";
            iframe.style.right = "0";
            iframe.style.bottom = "0";
            iframe.style.width = "0";
            iframe.style.height = "0";
            iframe.style.border = "0";
            document.body.appendChild(iframe);

            const html = generateThermalReceiptHtml(receipt, paperWidth);

            const doc = iframe.contentWindow?.document;
            if (doc) {
              doc.open();
              doc.write(html);
              doc.close();

              setTimeout(() => {
                try {
                  iframe.contentWindow?.focus();
                  iframe.contentWindow?.print();
                  setTimeout(() => {
                    if (iframe.parentNode) {
                      document.body.removeChild(iframe);
                    }
                    resolve({ success: true });
                  }, 1000);
                } catch (e: any) {
                  window.print();
                  resolve({ success: true });
                }
              }, 250);
            } else {
              window.print();
              resolve({ success: true });
            }
          } catch (e: any) {
            console.error("Browser print fallback error:", e);
            window.print();
            resolve({ success: true });
          }
        });
      } catch (err: any) {
        console.error("Printing failed:", err);
        return { success: false, error: err.message || "Failed to print receipt" };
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
