/**
 * TypeScript re-export of the single-source receipt block model & HTML renderer.
 *
 * Architecture choice:
 * `desktop/electron-builder.json` packages only `desktop/src/**\/*` for Electron's
 * unbundled CommonJS main process. Keeping the canonical implementation in plain JS
 * (`desktop/src/receipt/receiptModel.js` and `desktop/src/receipt/renderHtml.js`)
 * and re-exporting it here with TypeScript types gives both Next.js and Electron
 * ONE shared source of truth with zero build step or duplication.
 */

const receiptModelCjs = require("../../desktop/src/receipt/receiptModel.js");
const renderHtmlCjs = require("../../desktop/src/receipt/renderHtml.js");

export type PaperWidth = "58mm" | "80mm";
export type TextAlign = "left" | "center" | "right";
export type TextSize = "normal" | "double" | "wide" | "tall";

export type ReceiptBlock =
  | {
      type: "text";
      text: string;
      align?: TextAlign;
      bold?: boolean;
      size?: TextSize;
    }
  | {
      type: "row";
      cols: [string, string] | [string, string, string];
      widths?: number[];
      align?: TextAlign[];
      bold?: boolean;
      size?: TextSize;
    }
  | {
      type: "divider";
      char?: string;
    }
  | {
      type: "qr";
      payload: string;
      size?: number;
    }
  | {
      type: "barcode";
      payload: string;
      symbology?: "CODE128";
    }
  | {
      type: "feed";
      lines?: number;
    }
  | {
      type: "cut";
      mode?: "partial" | "full";
    };

export interface ReceiptModel {
  orderNumber: string;
  paperWidth: PaperWidth;
  columns: number;
  meta: {
    hasCashPayment: boolean;
  };
  blocks: ReceiptBlock[];
}

export interface ReceiptLineInput {
  name: string;
  qtyMilli?: number;
  uom?: string;
  unit?: string;
  quantity?: number;
  rate?: number;
  price?: number;
  amount?: number;
  total?: number;
  mrp?: number;
}

export interface ReceiptPaymentInput {
  method: string;
  amount: number;
  tendered?: number | null;
  changeDue?: number | null;
  reference?: string | null;
}

export interface ReceiptModelInput {
  paperWidth?: PaperWidth;
  orderNumber?: string;
  billNo?: string;
  channel?: string;
  storeName?: string;
  storeAddress?: string;
  storePhone?: string;
  fssai?: string;
  fssaiNo?: string;
  createdAt?: string | Date;
  cashierName?: string | null;
  customerName?: string | null;
  customerPhone?: string | null;
  items?: ReceiptLineInput[];
  subtotal?: number;
  mrpSavings?: number;
  discount?: number;
  roundOff?: number;
  total?: number;
  payments?: ReceiptPaymentInput[];
  paymentMethod?: string;
  amountPaid?: number;
  tendered?: number;
  changeDue?: number;
  reference?: string | null;
  khataBalance?: number | null;
  loyaltyTokensEarned?: number;
  upiQrPayload?: string | null;
  barcode?: string | null;
  footerLines?: string[];
  report?: { title: string; rows: [string, string][] };
}

export const PAPER_COLS: Record<PaperWidth, number> = receiptModelCjs.PAPER_COLS;

export const formatPaise: (paise: number | null | undefined, decimals?: number) => string =
  receiptModelCjs.formatPaise;

export const formatMilliQty: (qtyMilli: number | null | undefined) => string =
  receiptModelCjs.formatMilliQty;

export const formatItemQtyLabel: (item: ReceiptLineInput) => string =
  receiptModelCjs.formatItemQtyLabel;

export const buildReceiptModel: (input: ReceiptModelInput) => ReceiptModel =
  receiptModelCjs.buildReceiptModel;

export const escapeHtml: (str: string | null | undefined) => string = renderHtmlCjs.escapeHtml;

export const renderHtml: (model: ReceiptModel, symbols?: Record<string, string>) => string = renderHtmlCjs.renderHtml;
