import { useEffect, useRef } from "react";
import type { ReceiptData } from "@/lib/types";
import type { POSCartItem } from "@/components/pos/CartPanel";
import { storeInfo } from "@/lib/storeInfo";

export const CUSTOMER_DISPLAY_CHANNEL = "semart-pos-display";

export interface CustomerDisplayLine {
  key: string;
  name: string;
  qtyLabel: string;
  rate: number; // paise
  amount: number; // paise
}

export type CustomerDisplayMessage =
  | {
      type: "idle";
      storeName?: string;
    }
  | {
      type: "cart";
      lines: CustomerDisplayLine[];
      itemCount: number;
      savings: number; // paise
      total: number; // paise
      lastAddedKey?: string;
      storeName?: string;
    }
  | {
      type: "payment";
      amountDue: number; // paise
      upiPayload: string;
      paid: boolean;
      changeDue: number; // paise
      billNo?: string;
      storeName?: string;
    }
  | {
      type: "sync-request";
    };

export type CustomerDisplayViewState =
  | {
      mode: "idle";
      storeName: string;
    }
  | {
      mode: "cart";
      storeName: string;
      lines: CustomerDisplayLine[];
      itemCount: number;
      savings: number;
      total: number;
      lastAddedKey?: string;
    }
  | {
      mode: "pay";
      storeName: string;
      amountDue: number;
      upiPayload: string;
      billNo?: string;
    }
  | {
      mode: "done";
      storeName: string;
      amountDue: number;
      changeDue: number;
      billNo?: string;
    };

export const INITIAL_CUSTOMER_DISPLAY_STATE: CustomerDisplayViewState = {
  mode: "idle",
  storeName: storeInfo.brandName,
};

export interface UpiPayloadInput {
  vpa: string;
  storeName: string;
  amountPaise: number;
  billNo?: string;
}

/**
 * Builds a standard UPI deep-link URI:
 * upi://pay?pa=<VPA>&pn=<store>&am=<rupees>&tn=<billNo>&cu=INR
 */
export function buildUpiPayload({
  vpa,
  storeName,
  amountPaise,
  billNo = "POS",
}: UpiPayloadInput): string {
  const safePaise = Number.isFinite(amountPaise) && amountPaise > 0 ? amountPaise : 0;
  const am = (safePaise / 100).toFixed(2);
  const pa = encodeURIComponent(vpa.trim());
  const pn = encodeURIComponent(storeName.trim());
  const tn = encodeURIComponent((billNo || "POS").trim());
  return `upi://pay?pa=${pa}&pn=${pn}&am=${am}&tn=${tn}&cu=INR`;
}

/**
 * Pure reducer transitioning the customer display view state on incoming BroadcastChannel messages.
 */
export function reduceCustomerDisplayState(
  state: CustomerDisplayViewState,
  message: CustomerDisplayMessage
): CustomerDisplayViewState {
  if (!message || typeof message !== "object") {
    return state;
  }

  switch (message.type) {
    case "idle":
      return {
        mode: "idle",
        storeName: message.storeName || state.storeName,
      };
    case "cart":
      return {
        mode: "cart",
        storeName: message.storeName || state.storeName,
        lines: message.lines,
        itemCount: message.itemCount,
        savings: message.savings,
        total: message.total,
        lastAddedKey: message.lastAddedKey,
      };
    case "payment":
      if (message.paid) {
        return {
          mode: "done",
          storeName: message.storeName || state.storeName,
          amountDue: message.amountDue,
          changeDue: message.changeDue,
          billNo: message.billNo,
        };
      }
      return {
        mode: "pay",
        storeName: message.storeName || state.storeName,
        amountDue: message.amountDue,
        upiPayload: message.upiPayload,
        billNo: message.billNo,
      };
    case "sync-request":
      return state;
    default:
      return state;
  }
}

function createChannel(): BroadcastChannel | null {
  if (typeof BroadcastChannel === "undefined") {
    return null;
  }
  return new BroadcastChannel(CUSTOMER_DISPLAY_CHANNEL);
}

/**
 * Publishes a single typed message to the customer-facing display BroadcastChannel.
 */
export function publishCustomerDisplayMessage(message: CustomerDisplayMessage): void {
  const channel = createChannel();
  if (!channel) return;
  try {
    channel.postMessage(message);
  } finally {
    channel.close();
  }
}

/**
 * Subscribes to customer-facing display BroadcastChannel messages and returns an unsubscribe function.
 */
export function subscribeCustomerDisplay(
  onMessage: (message: CustomerDisplayMessage) => void
): () => void {
  const channel = createChannel();
  if (!channel) return () => {};

  const handler = (event: MessageEvent<CustomerDisplayMessage>) => {
    if (event.data && typeof event.data === "object") {
      onMessage(event.data);
    }
  };

  channel.addEventListener("message", handler);
  return () => {
    channel.removeEventListener("message", handler);
    channel.close();
  };
}

export interface CustomerDisplayPaymentState {
  isPaymentOpen: boolean;
  isReceiptModalOpen: boolean;
  activeReceipt: ReceiptData | null;
  subtotal: number; // paise
  vpa?: string;
  upiAmount?: number;
  billNo?: string;
  totals?: { lines: CustomerDisplayLine[]; itemCount: number; savings: number; total: number };
  storeName?: string;
}

function getDefaultUpiVpa(): string {
  return (
    (typeof process !== "undefined" && process.env.NEXT_PUBLIC_UPI_VPA?.trim()) ||
    "semart@upi"
  );
}

/**
 * Publishes live POS cart and payment state to the customer-facing second screen.
 */
export function usePublishCustomerDisplay(
  cart: POSCartItem[],
  paymentState: CustomerDisplayPaymentState
): void {
  const prevQtyRef = useRef<Map<string, number>>(new Map());
  const latestMessageRef = useRef<CustomerDisplayMessage>({
    type: "idle",
    storeName: paymentState.storeName || storeInfo.brandName,
  });

  useEffect(() => {
    const storeName = paymentState.storeName || storeInfo.brandName;
    const vpa = paymentState.vpa || getDefaultUpiVpa();

    let nextMessage: CustomerDisplayMessage;

    if (paymentState.isReceiptModalOpen && paymentState.activeReceipt) {
      const receipt = paymentState.activeReceipt;
      nextMessage = {
        type: "payment",
        amountDue: receipt.total,
        upiPayload: buildUpiPayload({
          vpa,
          storeName: receipt.storeName || storeName,
          amountPaise: receipt.total,
          billNo: receipt.orderNumber,
        }),
        paid: true,
        changeDue: receipt.changeDue ?? 0,
        billNo: receipt.orderNumber,
        storeName: receipt.storeName || storeName,
      };
      prevQtyRef.current.clear();
    } else if (paymentState.isPaymentOpen && paymentState.subtotal > 0) {
      nextMessage = {
        type: "payment",
        amountDue: paymentState.upiAmount || paymentState.subtotal,
        upiPayload: paymentState.upiAmount === 0 ? "" : buildUpiPayload({
          vpa,
          storeName,
          amountPaise: paymentState.upiAmount ?? paymentState.subtotal,
          billNo: paymentState.billNo ?? "POS",
        }),
        paid: false,
        changeDue: 0,
        storeName,
      };
    } else if (paymentState.totals?.lines.length) {
      const { lines, itemCount, savings, total } = paymentState.totals;
      let lastAddedKey: string | undefined;
      const nextQty = new Map<string, number>();
      for (const line of lines) {
        const quantity = Number.parseFloat(line.qtyLabel);
        if (quantity > (prevQtyRef.current.get(line.key) ?? 0)) lastAddedKey = line.key;
        nextQty.set(line.key, quantity);
      }
      prevQtyRef.current = nextQty;
      nextMessage = { type: "cart", lines, itemCount, savings, total, lastAddedKey, storeName };
    } else if (cart.length > 0) {
      const prevMap = prevQtyRef.current;
      let lastAddedKey: string | undefined;

      const lines: CustomerDisplayLine[] = cart.map((item) => {
        const key = item.product.id;
        const prevQty = prevMap.get(key) ?? 0;
        if (item.quantity > prevQty) {
          lastAddedKey = key;
        }
        return {
          key,
          name: item.product.name,
          qtyLabel: item.product.unit
            ? `${item.quantity} × ${item.product.unit}`
            : String(item.quantity),
          rate: item.product.price,
          amount: item.product.price * item.quantity,
        };
      });

      const nextMap = new Map<string, number>();
      let itemCount = 0;
      let savings = 0;
      let total = 0;

      for (const item of cart) {
        nextMap.set(item.product.id, item.quantity);
        itemCount += item.quantity;
        total += item.product.price * item.quantity;
        if (item.product.mrp > item.product.price) {
          savings += (item.product.mrp - item.product.price) * item.quantity;
        }
      }
      prevQtyRef.current = nextMap;

      nextMessage = {
        type: "cart",
        lines,
        itemCount,
        savings,
        total,
        lastAddedKey,
        storeName,
      };
    } else {
      prevQtyRef.current.clear();
      nextMessage = {
        type: "idle",
        storeName,
      };
    }

    latestMessageRef.current = nextMessage;
    publishCustomerDisplayMessage(nextMessage);
  }, [
    cart,
    paymentState.isPaymentOpen,
    paymentState.isReceiptModalOpen,
    paymentState.activeReceipt,
    paymentState.subtotal,
    paymentState.vpa,
    paymentState.upiAmount,
    paymentState.billNo,
    paymentState.totals,
    paymentState.storeName,
  ]);

  // Respond to sync-request when a customer display window opens mid-session
  useEffect(() => {
    return subscribeCustomerDisplay((msg) => {
      if (msg.type === "sync-request") {
        publishCustomerDisplayMessage(latestMessageRef.current);
      }
    });
  }, []);
}
