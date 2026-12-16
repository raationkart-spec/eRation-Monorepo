"use client";

import { useEffect, useRef } from "react";

export interface UseBarcodeScannerOptions {
  enabled?: boolean;
  minLength?: number;
  maxIntervalMs?: number;
  onScan: (barcode: string) => void;
}

/**
 * Global USB HID barcode scanner listener.
 * Hardware barcode scanners emulate a keyboard typing characters rapidly (< 50ms apart)
 * terminated by Enter. This hook captures scans anywhere on the POS screen without
 * interfering with normal human typing inside form inputs or modals.
 */
export function useBarcodeScanner({
  enabled = true,
  minLength = 4,
  maxIntervalMs = 55,
  onScan,
}: UseBarcodeScannerOptions) {
  const bufferRef = useRef<string>("");
  const lastKeyTimeRef = useRef<number>(0);
  const onScanRef = useRef(onScan);
  onScanRef.current = onScan;

  useEffect(() => {
    if (!enabled) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      // Skip if focus is inside an input, textarea, select, or contentEditable
      // (the search input handles its own Enter-to-scan cleanly).
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable)
      ) {
        return;
      }

      if (e.ctrlKey || e.altKey || e.metaKey) return;

      const now = Date.now();
      const elapsed = now - lastKeyTimeRef.current;

      if (e.key === "Enter") {
        const scanned = bufferRef.current.trim();
        bufferRef.current = "";
        lastKeyTimeRef.current = 0;

        if (scanned.length >= minLength) {
          e.preventDefault();
          onScanRef.current(scanned);
        }
        return;
      }

      // Printable single character
      if (e.key.length === 1) {
        if (elapsed > maxIntervalMs) {
          bufferRef.current = e.key;
        } else {
          bufferRef.current += e.key;
        }
        lastKeyTimeRef.current = now;
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [enabled, minLength, maxIntervalMs]);
}
