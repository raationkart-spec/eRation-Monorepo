import { API_BASE_URL } from "./api";

export interface RiderAssignment {
  id: string;
  orderId: string;
  assignedAt: string;
  deliveredAt: string | null;
  codCollected: number;
  codMethod: "CASH" | "UPI" | null;
  order: {
    id: string;
    orderNumber: string;
    status: string;
    customerName: string;
    customerPhone: string;
    addressLine: string;
    total: number;
    notes: string | null;
    paymentStatus: string;
    items: { name: string; qtyMilli: number; unit: string }[];
  };
}

export interface RiderOrders {
  assignments: RiderAssignment[];
  cashInHand: { collected: number; deposited: number; pending: number };
}

async function call<T>(path: string, token: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(`${API_BASE_URL}${path}`, {
    ...init,
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.error || `Request failed (${res.status})`);
  return data as T;
}

export const riderApi = {
  orders: (token: string) => call<RiderOrders>("/api/rider/orders", token),
  deliver: (token: string, orderId: string, method: "CASH" | "UPI") =>
    call<{ alreadyDelivered: boolean }>(`/api/rider/orders/${encodeURIComponent(orderId)}/deliver`, token, {
      method: "POST",
      body: JSON.stringify({ method }),
    }),
};

/** Google Maps search intent for a delivery address (opens the Maps app, or the browser as a fallback). */
export const mapsUrl = (address: string) =>
  `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(address)}&travelmode=driving`;
