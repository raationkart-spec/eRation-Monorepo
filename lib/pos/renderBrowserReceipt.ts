import JsBarcode from "jsbarcode";
import QRCode from "qrcode";
import { buildReceiptModel, renderHtml, type ReceiptModelInput } from "./receiptModel";

export async function renderBrowserReceipt(receipt: ReceiptModelInput) {
  const model = buildReceiptModel(receipt);
  const symbols: Record<string, string> = {};
  for (const block of model.blocks) {
    if (block.type === "qr") {
      symbols[block.payload] = await QRCode.toDataURL(block.payload, { width: 168, margin: 2 });
    }
    if (block.type === "barcode") {
      const canvas = document.createElement("canvas");
      JsBarcode(canvas, block.payload, { format: "CODE128", width: 2, height: 54, margin: 10, displayValue: true });
      symbols[block.payload] = canvas.toDataURL("image/png");
    }
  }
  return renderHtml(model, symbols);
}
