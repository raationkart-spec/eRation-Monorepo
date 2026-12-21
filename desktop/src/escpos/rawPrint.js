/**
 * Windows Spooler RAW printing helper using PowerShell + inline C# P/Invoke to winspool.drv.
 * Uses a per-user, randomly named temp directory (mode 0700) to avoid shared temp-path races.
 */

const fs = require("fs");
const os = require("os");
const path = require("path");
const { execFile } = require("child_process");

const RAW_PRINT_PS1 = `param(
  [Parameter(Mandatory=$true)][string]$BinPath,
  [Parameter(Mandatory=$true)][string]$PrinterName,
  [string]$DocName = "Semart POS Receipt"
)

$ErrorActionPreference = "Stop"

Add-Type -TypeDefinition @"
using System;
using System.IO;
using System.Runtime.InteropServices;

public class RawPrinterHelper {
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  public struct DOCINFOW {
    [MarshalAs(UnmanagedType.LPWStr)] public string pDocName;
    [MarshalAs(UnmanagedType.LPWStr)] public string pOutputFile;
    [MarshalAs(UnmanagedType.LPWStr)] public string pDataType;
  }

  [DllImport("winspool.drv", EntryPoint = "OpenPrinterW", SetLastError = true, CharSet = CharSet.Unicode)]
  public static extern bool OpenPrinter(string szPrinter, out IntPtr hPrinter, IntPtr pd);

  [DllImport("winspool.drv", SetLastError = true)]
  public static extern bool ClosePrinter(IntPtr hPrinter);

  [DllImport("winspool.drv", EntryPoint = "StartDocPrinterW", SetLastError = true, CharSet = CharSet.Unicode)]
  public static extern int StartDocPrinter(IntPtr hPrinter, int level, ref DOCINFOW di);

  [DllImport("winspool.drv", SetLastError = true)]
  public static extern bool EndDocPrinter(IntPtr hPrinter);

  [DllImport("winspool.drv", SetLastError = true)]
  public static extern bool StartPagePrinter(IntPtr hPrinter);

  [DllImport("winspool.drv", SetLastError = true)]
  public static extern bool EndPagePrinter(IntPtr hPrinter);

  [DllImport("winspool.drv", SetLastError = true)]
  public static extern bool WritePrinter(IntPtr hPrinter, IntPtr pBytes, int dwCount, out int dwWritten);

  public static void SendFile(string printerName, string filePath, string docName) {
    byte[] bytes = File.ReadAllBytes(filePath);
    IntPtr hPrinter = IntPtr.Zero;
    IntPtr pUnmanagedBytes = IntPtr.Zero;
    try {
      if (!OpenPrinter(printerName, out hPrinter, IntPtr.Zero)) {
        throw new System.ComponentModel.Win32Exception(Marshal.GetLastWin32Error(), "OpenPrinter failed for " + printerName);
      }
      DOCINFOW di = new DOCINFOW();
      di.pDocName = docName;
      di.pDataType = "RAW";
      if (StartDocPrinter(hPrinter, 1, ref di) == 0) {
        throw new System.ComponentModel.Win32Exception(Marshal.GetLastWin32Error(), "StartDocPrinter failed");
      }
      try {
        if (!StartPagePrinter(hPrinter)) {
          throw new System.ComponentModel.Win32Exception(Marshal.GetLastWin32Error(), "StartPagePrinter failed");
        }
        try {
          pUnmanagedBytes = Marshal.AllocCoTaskMem(bytes.Length);
          Marshal.Copy(bytes, 0, pUnmanagedBytes, bytes.Length);
          int written = 0;
          if (!WritePrinter(hPrinter, pUnmanagedBytes, bytes.Length, out written) || written != bytes.Length) {
            throw new System.ComponentModel.Win32Exception(Marshal.GetLastWin32Error(), "WritePrinter failed");
          }
        } finally {
          EndPagePrinter(hPrinter);
        }
      } finally {
        EndDocPrinter(hPrinter);
      }
    } finally {
      if (pUnmanagedBytes != IntPtr.Zero) Marshal.FreeCoTaskMem(pUnmanagedBytes);
      if (hPrinter != IntPtr.Zero) ClosePrinter(hPrinter);
    }
  }
}
"@

[RawPrinterHelper]::SendFile($PrinterName, $BinPath, $DocName)
`;

/**
 * Creates a private, randomly named temp directory under os.tmpdir().
 * @returns {string}
 */
function createSecureTempDir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "semart-pos-"));
  try {
    fs.chmodSync(dir, 0o700);
  } catch {
    // chmod may be a no-op on Windows
  }
  return dir;
}

/**
 * Safely removes a temporary directory and its contents.
 * @param {string|null|undefined} dir
 */
function removeSecureTempDir(dir) {
  if (!dir) return;
  try {
    fs.rmSync(dir, { recursive: true, force: true });
  } catch {
    // ignore cleanup errors
  }
}

/**
 * Sends a raw ESC/POS Buffer to a named Windows printer via winspool.drv RAW datatype.
 * @param {Buffer} buffer
 * @param {string} printerName
 * @param {string} [docName="Semart POS Receipt"]
 * @returns {Promise<{ success: boolean, error?: string }>}
 */
function sendRawBufferToWindowsPrinter(buffer, printerName, docName = "Semart POS Receipt") {
  if (process.platform !== "win32") {
    return Promise.resolve({
      success: false,
      error: "RAW spooler printing is only supported on Windows",
    });
  }
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
    return Promise.resolve({ success: false, error: "Empty raw print buffer" });
  }
  if (!printerName || typeof printerName !== "string") {
    return Promise.resolve({ success: false, error: "Printer name is required for RAW print" });
  }

  let tmpDir = null;
  try {
    tmpDir = createSecureTempDir();
    const psPath = path.join(tmpDir, "rawPrint.ps1");
    const binPath = path.join(tmpDir, "payload.bin");

    fs.writeFileSync(psPath, RAW_PRINT_PS1, { encoding: "utf8", mode: 0o600 });
    fs.writeFileSync(binPath, buffer, { mode: 0o600 });

    return new Promise((resolve) => {
      execFile(
        "powershell.exe",
        [
          "-NoProfile",
          "-NonInteractive",
          "-ExecutionPolicy",
          "Bypass",
          "-File",
          psPath,
          "-BinPath",
          binPath,
          "-PrinterName",
          printerName,
          "-DocName",
          String(docName || "Semart POS Receipt").slice(0, 64),
        ],
        { timeout: 15000, windowsHide: true },
        (err, _stdout, stderr) => {
          removeSecureTempDir(tmpDir);
          if (err) {
            const msg = (stderr || err.message || "Windows RAW print failed").trim();
            resolve({ success: false, error: msg });
          } else {
            resolve({ success: true });
          }
        }
      );
    });
  } catch (err) {
    removeSecureTempDir(tmpDir);
    return Promise.resolve({ success: false, error: err?.message || "RAW print error" });
  }
}

module.exports = {
  createSecureTempDir,
  removeSecureTempDir,
  sendRawBufferToWindowsPrinter,
};
