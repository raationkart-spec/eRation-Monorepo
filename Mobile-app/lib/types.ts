// Domain types — exact mirror of QuickCart Next.js domain types.
// Money values are integers in paise (e.g. 100 paise = ₹1).

export type OrderStatus =
  | "PLACED"
  | "CONFIRMED"
  | "PACKED"
  | "OUT_FOR_DELIVERY"
  | "DELIVERED"
  | "CANCELLED";

export type PaymentStatus = "PENDING" | "COLLECTED" | "FAILED" | "REFUNDED";
export type PaymentMethod = "COD" | "RAZORPAY" | "UPI";
export type Role = "CUSTOMER" | "ADMIN" | "MANAGER" | "CASHIER" | "RIDER";
export type ProductUom = "PCS" | "KG" | "G" | "L" | "ML" | "PACK" | "BOX" | "DOZEN";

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
  categorySlug?: string;
  brand?: string;
  unit: string;
  mrp: number; // paise
  price: number; // paise
  stockQty?: number;
  lowStockThreshold?: number;
  uom?: ProductUom;
  isLoose?: boolean;
  qtyStepMilli?: number;
  stockMilli?: number;
  lowStockMilli?: number;
  emoji?: string;
  imageUrl?: string | null;
  imageUrls?: string[];
  image?: string | null;
  images?: string[];
  tags?: string[];
  isActive?: boolean;
  isFeatured?: boolean;
  sortOrder?: number;
  itemCode?: string | null;
  barcode?: string | null;
  barcodeSymbology?: string | null;
  createdAt?: string;
  availability?: "IN_STOCK" | "OUT_OF_STOCK";
  isAvailable?: boolean;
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
  createdAt?: string;
}

export interface Banner {
  id: string;
  title: string;
  subtitle: string;
  emoji: string;
  imageUrl?: string | null;
  bg: string;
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
  product?: Product;
  dealId?: string;
  overridePrice?: number;
  bundleId?: string;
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
  /** Integer milli-units for loose items (0.250 kg = 250). Server prefers this over quantity. */
  qtyMilli?: number;
  subtotal: number;
}

export interface OrderStatusEvent {
  status: OrderStatus;
  note?: string;
  at: string; // ISO string
}

export interface Order {
  id: string;
  orderNumber: string;
  channel?: "ONLINE_WEB" | "ONLINE_MOBILE" | "POS";
  items: OrderItem[];
  address?: Omit<Address, "id" | "isDefault">;
  addressLine?: string;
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
  customerEmail?: string;
  deliverySlotId?: string | null;
  deliverySlot?: {
    id: string;
    date: string;
    startTime: string;
    endTime: string;
  } | null;
}

export interface DeliverySlot {
  id: string;
  date: string;
  startTime: string;
  endTime: string;
  capacity: number;
  bookedCount: number;
  availableCount: number;
  isActive: boolean;
}

export interface SavedListItem {
  id: string;
  listId: string;
  productId: string;
  qtyMilli: number;
  product: Product | null;
}

export interface SavedList {
  id: string;
  name: string;
  isDefault: boolean;
  items: SavedListItem[];
  updatedAt: string;
}

export interface User {
  id: string;
  name: string;
  phone?: string;
  email?: string;
  role: Role;
  image?: string;
  tokenBalance?: number;
}

export interface StoreConfig {
  storeName: string;
  supportPhone: string;
  supportEmail: string;
  deliveryFee: number; // paise
  freeDeliveryThreshold: number; // paise
  platformFee: number; // paise
  minOrderValue: number; // paise
}
