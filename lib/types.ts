// Domain types — mirrors the PRD Prisma schema, trimmed for the demo.
// All money values are integers in paise.

export type OrderStatus =
  | "PLACED"
  | "CONFIRMED"
  | "PACKED"
  | "OUT_FOR_DELIVERY"
  | "DELIVERED"
  | "CANCELLED";

export type PaymentStatus = "PENDING" | "COLLECTED" | "FAILED" | "REFUNDED";
export type PaymentMethod = "COD" | "RAZORPAY" | "UPI" | "CASH" | "CARD" | "OTHER" | "CREDIT" | "WALLET";
export type Role = "CUSTOMER" | "ADMIN" | "CASHIER" | "MANAGER" | "RIDER";
export type OrderChannel = "ONLINE_WEB" | "ONLINE_MOBILE" | "POS";

export interface Category {
  id: string;
  name: string;
  slug: string;
  emoji: string;
  imageUrl?: string | null;
  sortOrder: number;
  isActive: boolean;
}

export interface Product {
  id: string;
  name: string;
  slug: string;
  description?: string;
  categorySlug: string;
  brand?: string;
  unit: string;
  mrp: number; // paise
  price: number; // paise
  stockQty: number;
  stockMilli?: number;
  lowStockMilli?: number;
  qtyStepMilli?: number;
  isLoose?: boolean;
  uom?: "PCS" | "KG" | "G" | "L" | "ML" | "PACK" | "BOX" | "DOZEN";
  lowStockThreshold: number;
  emoji: string;
  imageUrl?: string | null;
  imageUrls?: string[];
  image?: string | null;
  images?: string[];
  tags: string[];
  isActive: boolean;
  isFeatured: boolean;
  sortOrder: number;
  itemCode?: string | null;
  barcode?: string | null;
  barcodeSymbology?: string | null;
  createdAt?: string;
  availability?: "IN_STOCK" | "OUT_OF_STOCK";
  isAvailable?: boolean;
}

export interface StorefrontBarcodeProduct {
  id: string;
  name: string;
  slug: string;
  price: number; // paise
  mrp: number; // paise
  image?: string | null;
  imageUrl?: string | null;
  emoji?: string;
  unit: string;
  availability: "IN_STOCK" | "OUT_OF_STOCK";
  isAvailable: boolean;
}

export interface FlashDeal {
  id: string;
  productId: string;
  product: Product;
  salePrice: number; // paise
  startsAt: string;
  endsAt: string;
  isActive: boolean;
}

export interface BundleItem {
  id: string;
  productId: string;
  product: Product;
  quantity: number;
}

export interface Bundle {
  id: string;
  name: string;
  description?: string;
  tag?: string;
  imageUrl?: string | null;
  price: number; // paise
  isActive: boolean;
  items: BundleItem[];
}

export interface Coupon {
  id: string;
  code: string;
  description?: string;
  discountType: "PERCENTAGE" | "FLAT";
  discountValue: number;
  minOrderValue: number;
  maxDiscount?: number;
  expiresAt?: string;
  usageLimit?: number;
  usedCount: number;
  isActive: boolean;
  isPublic?: boolean;
  createdAt?: string;
}

export interface Banner {
  id: string;
  title: string;
  subtitle: string;
  emoji: string;
  imageUrl?: string | null;
  bg: string; // tailwind gradient classes
  linkUrl?: string;
  isActive: boolean;
  sortOrder: number;
}

export interface Address {
  id: string;
  label?: string;
  name: string;
  phone: string;
  line1: string;
  line2?: string;
  landmark?: string;
  city: string;
  state: string;
  pincode: string;
  isDefault: boolean;
}

export interface CartItem {
  productId: string;
  quantity: number;
  qtyMilli?: number;
  dealId?: string;
  overridePrice?: number;
  bundleId?: string;
  productSnapshot?: Product;
}

export interface OrderItem {
  productId: string;
  name: string;
  unit: string;
  emoji: string;
  imageUrl?: string | null;
  price: number;
  mrp: number;
  quantity: number;
  subtotal: number;
}

export interface OrderStatusEvent {
  status: OrderStatus;
  note?: string;
  at: string; // ISO
}

export interface Payment {
  id: string;
  orderId: string;
  amount: number;
  tenderedAmount?: number | null;
  changeAmount?: number | null;
  method: PaymentMethod;
  status: PaymentStatus;
  reference?: string | null;
  notes?: string | null;
  recordedById?: string | null;
  recordedByName?: string | null;
  paidAt: string;
  createdAt: string;
}

export interface ReceiptItem {
  name: string;
  unit: string;
  quantity: number;
  price: number;
  total: number;
}

export interface ReceiptData {
  orderId: string;
  orderNumber: string;
  storeName: string;
  storeAddress: string;
  storePhone?: string;
  cashierName?: string;
  channel: OrderChannel;
  customerName?: string;
  customerPhone?: string;
  createdAt: string;
  items: ReceiptItem[];
  subtotal: number;
  discount: number;
  total: number;
  paymentMethod: PaymentMethod;
  amountPaid: number;
  tendered?: number;
  changeDue?: number;
  reference?: string | null;
}

export interface POSOrderPayload {
  idempotencyKey: string;
  items: Array<{ productId: string; quantity: number }>;
  payment: {
    method: "CASH" | "UPI" | "CARD" | "OTHER";
    amount: number; // paise
    tendered?: number; // paise
    reference?: string | null;
  };
  customer?: {
    name?: string;
    phone?: string;
  };
  notes?: string;
}

export interface Order {
  id: string;
  orderNumber: string;
  channel?: OrderChannel;
  items: OrderItem[];
  address: Omit<Address, "id" | "isDefault">;
  status: OrderStatus;
  paymentMethod: PaymentMethod;
  paymentStatus: PaymentStatus;
  subtotal: number;
  deliveryFee: number;
  platformFee: number;
  discount: number;
  couponCode?: string;
  tokenDiscount?: number;
  tokensEarned?: number;
  tokensRedeemed?: number;
  total: number;
  notes?: string;
  createdAt: string;
  deliveredAt?: string;
  statusHistory: OrderStatusEvent[];
  customerName: string;
  customerPhone: string;
  payments?: Payment[];
  deliverySlotId?: string | null;
  deliverySlot?: {
    id: string;
    date: string;
    startTime: string;
    endTime: string;
  } | null;
}

export interface User {
  id: string;
  name: string;
  phone?: string;
  email?: string;
  role: Role;
  image?: string;
}

// ─── Bulk Import Types ───
export type ImportRowStatus = "valid" | "incomplete" | "error";

export interface ImportRow {
  raw: Record<string, string>;
  product: Partial<Product> & { name: string };
  status: ImportRowStatus;
  issues: string[];
  activeOverride?: boolean;
}

