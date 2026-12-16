# QuickCart Desktop POS (Windows Electron Shell)

The QuickCart Desktop POS is a lightweight, secure Electron shell designed to package the `/admin/pos` workstation for Windows cashier terminals with hardware thermal receipt printing.

---

## Architecture & Security

- **Security Model**:
  - `nodeIntegration: false`: Renderer has zero direct Node.js or OS shell access.
  - `contextIsolation: true`: Preload script runs in an isolated context.
  - `sandbox: true`: Chromium renderer sandbox is strictly enforced.
  - Minimal `contextBridge` whitelist: Only `printReceipt`, `getPrinters`, `testPrint`, and `getVersion` are exposed to the POS window.
- **Printing Pipeline**:
  - Silent thermal printing via Electron's `webContents.print({ silent: true, deviceName })` through the Windows Spooler.
  - Automatically targets 80mm or 58mm thermal paper rolls with zero margins.
  - Safe browser fallback (`window.print()` targeting a hidden iframe) when accessed via standard Chrome/Edge browsers.

---

## Local Development Setup

### 1. Prerequisites
- Node.js 20+
- Main QuickCart Next.js server running:
  ```bash
  # From root directory:
  npm run dev
  ```

### 2. Launching Electron Shell
```bash
cd desktop
npm install
npm run dev
```

By default, the Electron shell points to `http://localhost:3000/admin/pos`.
To point to a production deployment or custom dark store URL:
```bash
# Windows PowerShell:
$env:POS_URL="https://quickcart-nu-nine.vercel.app/admin/pos"; npm start

# Linux/macOS:
POS_URL="https://quickcart-nu-nine.vercel.app/admin/pos" npm start
```

---

## Thermal Printer Setup on Windows

1. Connect the USB thermal receipt printer (e.g. Epson TM-T20, TVS RP 3200, POS-80, Xprinter).
2. Install the manufacturer's Windows printer driver so the printer appears in **Windows Settings -> Printers & scanners** (e.g. named `POS-80` or `EPSON TM-T20`).
3. Set the paper size in printer properties to **80mm x Receipt** (or 58mm).
4. Launch the QuickCart POS desktop app:
   - The printer dropdown in the top header will automatically detect the Windows printer.
   - All completed sales will print silently without popping up a browser print dialog.

---

## Building the Windows Installer (`.exe`)

To package a standalone Windows installer:
```bash
cd desktop
npm install
npm run dist
```
This produces:
- `desktop/dist/QuickCart POS Setup 1.0.0.exe` (Standard NSIS installer with desktop shortcut).
- `desktop/dist/QuickCart POS 1.0.0.exe` (Portable standalone executable requiring no installation).

---

## Hardware Testing Note
- **Silent Print Verification on Windows**:
  - Test print calibration can be verified using the `testPrint` action.
  - Physical paper cutter actuation and cash drawer kick (24V pulse via RJ11 port) require physical connection to the thermal printer hardware.
