import React, { useState, useEffect } from "react";
import {
  View,
  Text,
  StyleSheet,
  SafeAreaView,
  ScrollView,
  TouchableOpacity,
  TextInput,
  ActivityIndicator,
  Platform,
  StatusBar,
} from "react-native";
import { useRouter } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { ArrowLeft, MapPin, CreditCard, ShieldCheck, Check, Plus, Clock } from "lucide-react-native";

import { useCartStore } from "../store/useCartStore";
import { useShopStore } from "../store/useShopStore";
import { useAuthStore } from "../store/useAuthStore";
import { useCatalogStore } from "../store/useCatalogStore";

import { BillSummary } from "../components/BillSummary";
import { Toast } from "../components/Toast";
import { api } from "../lib/api";
import { registerForPushNotificationsAsync } from "../lib/notifications";
import { formatMoney } from "../lib/format";
import { SEMART_COLORS, TABULAR_NUMS, SHADOWS } from "../lib/theme";
import type { Product, PaymentMethod, Order, Address, DeliverySlot } from "../lib/types";

export default function CheckoutScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const user = useAuthStore((s) => s.user);
  const authToken = useAuthStore((s) => s.authToken);
  const tokenBalance = useAuthStore((s) => s.tokenBalance);
  const setTokenBalance = useAuthStore((s) => s.setTokenBalance);

  const topPadding = Math.max(insets.top, Platform.OS === "android" ? StatusBar.currentHeight || 28 : 12);

  const items = useCartStore((s) => s.items);
  const clearCart = useCartStore((s) => s.clear);
  const syncStockLimits = useCartStore((s) => s.syncStockLimits);

  const addresses = useShopStore((s) => s.addresses);
  const addAddress = useShopStore((s) => s.addAddress);
  const appliedCoupon = useShopStore((s) => s.appliedCoupon);
  const addOrder = useShopStore((s) => s.addOrder);
  const setAppliedCoupon = useShopStore((s) => s.setAppliedCoupon);

  const [products, setProducts] = useState<Product[]>([]);
  const [selectedAddressId, setSelectedAddressId] = useState<string>("");
  const [showNewAddressForm, setShowNewAddressForm] = useState(false);

  // QuickCoins state
  const [tokenInput, setTokenInput] = useState<string>("");
  const [tokensApplied, setTokensApplied] = useState<number>(0);

  // New Address Form State (normalize +91 prefix from Truecaller so 10-digit input works cleanly)
  const normalizedInitialPhone = (user?.phone || "").replace(/\D/g, "").slice(-10);
  const [formName, setFormName] = useState(user?.name || "");
  const [formPhone, setFormPhone] = useState(normalizedInitialPhone);
  const [formLine1, setFormLine1] = useState("");
  const [formLandmark, setFormLandmark] = useState("");
  const [formPincode, setFormPincode] = useState("734001");
  const [formLabel, setFormLabel] = useState("Home");

  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>("COD");
  const [deliverySlots, setDeliverySlots] = useState<DeliverySlot[]>([]);
  const [selectedSlotId, setSelectedSlotId] = useState<string | null>(null);
  const [notes, setNotes] = useState("");
  const [placing, setPlacing] = useState(false);
  const [checkoutError, setCheckoutError] = useState<string | null>(null);
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [storeFees, setStoreFees] = useState({
    deliveryFee: 3900,
    freeThreshold: 39900,
    platformFee: 200,
  });
  const [checkoutIdempotencyKey, setCheckoutIdempotencyKey] = useState<string>(
    () => `mob_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`
  );

  // Rotate idempotency key only when cart composition changes
  const cartFingerprint = items.map((i) => `${i.productId}:${i.quantity}`).sort().join("|");
  useEffect(() => {
    setCheckoutIdempotencyKey(`mob_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`);
  }, [cartFingerprint]);

  useEffect(() => {
    async function loadData() {
      try {
        const [prodsRes, serverTokens, cfg, slotsRes] = await Promise.all([
          api.getProducts(),
          api.getTokenBalance(authToken),
          api.getConfig(),
          api.getDeliverySlots(),
        ]);
        setProducts(prodsRes);
        setDeliverySlots(slotsRes);
        syncStockLimits(prodsRes);
        if (typeof serverTokens === "number" && serverTokens > 0) {
          setTokenBalance(serverTokens);
        }
        if (cfg) {
          setStoreFees({
            deliveryFee: cfg.deliveryFee ?? 3900,
            freeThreshold: cfg.freeDeliveryThreshold ?? 39900,
            platformFee: cfg.platformFee ?? 200,
          });
        }
      } catch (e) {
        console.log("Checkout products load error:", e);
      }
    }
    loadData();
  }, [user?.email, setTokenBalance]);

  useEffect(() => {
    if (user?.name && !formName) setFormName(user.name);
    if (user?.phone && !formPhone) {
      setFormPhone(user.phone.replace(/\D/g, "").slice(-10));
    }
  }, [user?.name, user?.phone]);

  useEffect(() => {
    if (addresses.length > 0 && !selectedAddressId) {
      const def = addresses.find((a) => a.isDefault) || addresses[0];
      setSelectedAddressId(def.id);
      setShowNewAddressForm(false);
    } else if (addresses.length === 0) {
      setShowNewAddressForm(true);
    }
  }, [addresses, selectedAddressId]);

  const selectedAddress = addresses.find((a) => a.id === selectedAddressId);

  const cartProductMap = items
    .map((item) => {
      const prod = products.find((p) => p.id === item.productId) || item.product;
      if (!prod) return null;
      return { item, product: prod };
    })
    .filter(Boolean) as { item: (typeof items)[0]; product: Product }[];

  const itemTotal = cartProductMap.reduce((acc, { item, product }) => {
    const price = item.overridePrice ?? product.price;
    return acc + Math.round(price * item.quantity);
  }, 0);

  const deliveryFee = storeFees.deliveryFee;
  const freeThreshold = storeFees.freeThreshold;
  const platformFee = storeFees.platformFee;
  const isFreeDelivery = itemTotal >= freeThreshold;
  const actualDeliveryFee = isFreeDelivery ? 0 : deliveryFee;

  const tokenDiscount = Math.floor(tokensApplied / 100) * 2500;
  const grandTotal = Math.max(
    0,
    itemTotal + actualDeliveryFee + platformFee - (appliedCoupon?.discount || 0) - tokenDiscount
  );

  const applyTokens = () => {
    const num = parseInt(tokenInput, 10);
    if (isNaN(num) || num < 100) {
      setToastMessage("Enter at least 100 QuickCoins (in multiples of 100)");
      return;
    }
    const blocks = Math.floor(Math.min(num, tokenBalance) / 100);
    if (blocks <= 0) {
      setToastMessage("Not enough QuickCoins to redeem");
      return;
    }
    const applied = blocks * 100;
    setTokensApplied(applied);
    setToastMessage(`Applied ${applied} QuickCoins (-${formatMoney(blocks * 2500)}) 🎉`);
  };

  const removeTokens = () => {
    setTokensApplied(0);
    setTokenInput("");
    setToastMessage("QuickCoins removed");
  };

  const handlePlaceOrder = async () => {
    setCheckoutError(null);
    let finalAddress: Omit<Address, "id"> | Address | undefined = selectedAddress;

    // Validate phone number and address if submitting new address or if no selected address
    if (showNewAddressForm || !finalAddress) {
      const cleanFormPhone = formPhone.replace(/\D/g, "").slice(-10);
      if (!formName.trim()) {
        setCheckoutError("Please enter your full name");
        setToastMessage("Please enter your full name");
        return;
      }
      if (cleanFormPhone.length < 10) {
        setCheckoutError("Phone number is compulsory (10 digits)");
        setToastMessage("Phone number is compulsory (10 digits)");
        return;
      }
      if (!formLine1.trim()) {
        setCheckoutError("Please enter your delivery street address");
        setToastMessage("Please enter your delivery street address");
        return;
      }
      if (!formPincode.trim() || formPincode.trim().length < 6) {
        setCheckoutError("Please enter a valid 6-digit pincode");
        setToastMessage("Please enter a valid 6-digit pincode");
        return;
      }

      // Save the new address
      const newAddr = addAddress({
        label: formLabel || "Home",
        name: formName.trim(),
        phone: cleanFormPhone,
        line1: formLine1.trim(),
        landmark: formLandmark.trim(),
        city: "Siliguri",
        state: "West Bengal",
        pincode: formPincode.trim(),
        isDefault: addresses.length === 0,
      });

      finalAddress = newAddr;
      setSelectedAddressId(newAddr.id);
    } else {
      // Validating phone number on existing selected address
      const cleanSavedPhone = (finalAddress.phone || "").replace(/\D/g, "");
      if (cleanSavedPhone.length < 10) {
        setCheckoutError("Phone number is compulsory (at least 10 digits)");
        setToastMessage("Phone number is compulsory (at least 10 digits)");
        return;
      }
    }

    if (items.length === 0 || cartProductMap.length === 0 || itemTotal <= 0) {
      setCheckoutError("Your cart is empty or items are no longer available.");
      setToastMessage("Your cart is empty or items are no longer available.");
      return;
    }

    setPlacing(true);
    try {
      const orderItems = cartProductMap.map(({ item, product }) => {
        const price = item.overridePrice ?? product.price;
        return {
          productId: product.id,
          name: product.name,
          unit: product.unit,
          emoji: product.emoji || "📦",
          imageUrl: product.imageUrl,
          price,
          mrp: product.mrp,
          // Loose items (kg/L) are sent as integer milli-units; packed items as whole units.
          quantity: product.isLoose ? item.quantity : Math.round(item.quantity),
          ...(product.isLoose ? { qtyMilli: Math.round(item.quantity * 1000) } : {}),
          subtotal: Math.round(price * item.quantity),
        };
      });

      const newOrderNumber = "QC" + Math.floor(100000 + Math.random() * 900000);
      const nowIso = new Date().toISOString();

      const orderPayload: Order = {
        id: "ord_" + Date.now(),
        orderNumber: newOrderNumber,
        channel: "ONLINE_MOBILE",
        items: orderItems,
        address: {
          name: finalAddress.name || formName.trim() || "Customer",
          phone: finalAddress.phone || formPhone.trim() || "",
          line1: finalAddress.line1 || "",
          line2: finalAddress.line2 || "",
          landmark: finalAddress.landmark || "",
          city: finalAddress.city || "Siliguri",
          state: finalAddress.state || "West Bengal",
          pincode: finalAddress.pincode || "734001",
          label: finalAddress.label || "Home",
        },
        status: "PLACED",
        paymentMethod,
        paymentStatus: paymentMethod === "COD" ? "PENDING" : "COLLECTED",
        subtotal: itemTotal,
        deliveryFee: actualDeliveryFee,
        platformFee,
        discount: appliedCoupon?.discount || 0,
        couponCode: appliedCoupon?.code,
        tokenDiscount,
        tokensEarned: Math.floor(itemTotal / 1000),
        tokensRedeemed: tokensApplied,
        total: grandTotal,
        notes,
        createdAt: nowIso,
        statusHistory: [
          {
            status: "PLACED",
            note: "Order received by Semart",
            at: nowIso,
          },
        ],
        customerName: user?.name || finalAddress.name || "Customer",
        customerPhone: user?.phone || finalAddress.phone || "",
        customerEmail: user?.email || "",
      };

      let serverOrderId = orderPayload.id;
      let serverOrderNumber = orderPayload.orderNumber;
      let earnedCoins = Math.floor(itemTotal / 1000);

      const res = await api.createOrder(
        {
          ...orderPayload,
          tokensToRedeem: tokensApplied,
          idempotencyKey: checkoutIdempotencyKey,
          slotId: selectedSlotId,
        },
        authToken
      );

      if (!res.success) {
        if (res.status === 400 || res.status === 409) {
          setCheckoutIdempotencyKey(
            `mob_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`
          );
        }
        const msg = res.error || "Failed to place order. Please try again.";
        setCheckoutError(msg);
        setToastMessage(msg);
        return;
      }

      if (res.orderId) {
        serverOrderId = res.orderId;
      }
      if (res.orderNumber) {
        serverOrderNumber = res.orderNumber;
      }
      if (typeof res.tokensEarned === "number") {
        earnedCoins = res.tokensEarned;
      }

      const finalizedOrder: Order = {
        ...orderPayload,
        id: serverOrderId,
        orderNumber: serverOrderNumber,
        tokensEarned: earnedCoins,
      };

      // Update local token balance
      setTokenBalance(Math.max(0, tokenBalance - tokensApplied + earnedCoins));

      addOrder(finalizedOrder);
      clearCart();
      setAppliedCoupon(null);
      useCatalogStore.getState().refreshCatalog(true).catch(() => {});
      void registerForPushNotificationsAsync(authToken).catch(() => {});

      router.replace(`/order-details/${finalizedOrder.id}`);
    } catch (e: any) {
      const msg = e?.message || "Could not place order. Please try again.";
      setCheckoutError(msg);
      setToastMessage(msg);
    } finally {
      setPlacing(false);
    }
  };

  return (
    <SafeAreaView style={styles.safeArea}>
      <View style={[styles.header, { paddingTop: topPadding + 6 }]}>
        <TouchableOpacity style={styles.backBtn} onPress={() => router.back()}>
          <ArrowLeft size={20} color="#101b2d" />
        </TouchableOpacity>
        <Text style={styles.headerTitle}>Checkout</Text>
      </View>

      <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={styles.scrollContent}>
        {/* Address Selection Card */}
        <View style={styles.card}>
          <View style={styles.cardHeader}>
            <MapPin size={18} color="#f65a0a" />
            <Text style={styles.cardTitle}>Delivery Address</Text>
          </View>

          {addresses.length > 0 && !showNewAddressForm ? (
            <View>
              {addresses.map((addr) => {
                const isSelected = addr.id === selectedAddressId;
                return (
                  <TouchableOpacity
                    key={addr.id}
                    style={[styles.addrBox, isSelected && styles.addrBoxSelected]}
                    onPress={() => setSelectedAddressId(addr.id)}
                    activeOpacity={0.8}
                  >
                    <View style={styles.addrRow}>
                      <View style={[styles.radio, isSelected && styles.radioSelected]}>
                        {isSelected ? <Check size={12} color="#ffffff" /> : null}
                      </View>
                      <View style={styles.addrTextWrapper}>
                        <Text style={styles.addrLabel}>{addr.label || "Home"} - {addr.name}</Text>
                        <Text style={styles.addrDetail}>
                          {addr.line1}, {addr.city} - {addr.pincode}
                        </Text>
                        <Text style={styles.addrPhone}>Phone: {addr.phone}</Text>
                      </View>
                    </View>
                  </TouchableOpacity>
                );
              })}

              <TouchableOpacity
                style={styles.addAddrBtn}
                onPress={() => setShowNewAddressForm(true)}
              >
                <Plus size={14} color="#f65a0a" />
                <Text style={styles.addAddrText}>Add Another Delivery Address</Text>
              </TouchableOpacity>
            </View>
          ) : (
            <View style={styles.formContainer}>
              <Text style={styles.formSectionSubtitle}>
                Please enter your delivery details. All fields marked with * are compulsory.
              </Text>

              <Text style={styles.inputLabel}>Full Name *</Text>
              <TextInput
                style={styles.textInput}
                placeholder="Enter your full name"
                placeholderTextColor="#94a3b8"
                value={formName}
                onChangeText={setFormName}
              />

              <Text style={styles.inputLabel}>Phone Number (Compulsory) *</Text>
              <TextInput
                style={styles.textInput}
                placeholder="Enter 10-digit mobile number"
                placeholderTextColor="#94a3b8"
                keyboardType="phone-pad"
                maxLength={10}
                value={formPhone}
                onChangeText={setFormPhone}
              />

              <Text style={styles.inputLabel}>House No. / Building / Street Address *</Text>
              <TextInput
                style={styles.textInput}
                placeholder="e.g. 142 Hill Cart Road, Pradhan Nagar"
                placeholderTextColor="#94a3b8"
                value={formLine1}
                onChangeText={setFormLine1}
              />

              <Text style={styles.inputLabel}>Landmark (Optional)</Text>
              <TextInput
                style={styles.textInput}
                placeholder="e.g. Near Air View Complex"
                placeholderTextColor="#94a3b8"
                value={formLandmark}
                onChangeText={setFormLandmark}
              />

              <Text style={styles.inputLabel}>Pincode *</Text>
              <TextInput
                style={styles.textInput}
                placeholder="e.g. 734001"
                placeholderTextColor="#94a3b8"
                keyboardType="number-pad"
                maxLength={6}
                value={formPincode}
                onChangeText={setFormPincode}
              />

              {addresses.length > 0 ? (
                <TouchableOpacity
                  style={styles.cancelAddrBtn}
                  onPress={() => setShowNewAddressForm(false)}
                >
                  <Text style={styles.cancelAddrText}>Cancel & Use Saved Address</Text>
                </TouchableOpacity>
              ) : null}
            </View>
          )}
        </View>

        {/* Delivery Slot Card */}
        <View style={styles.card}>
          <View style={styles.cardHeader}>
            <Clock size={18} color={SEMART_COLORS.orange} />
            <Text style={styles.cardTitle}>Delivery Slot</Text>
          </View>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
            <TouchableOpacity
              onPress={() => setSelectedSlotId(null)}
              style={{
                paddingHorizontal: 12,
                paddingVertical: 8,
                borderRadius: 10,
                borderWidth: 1,
                borderColor: selectedSlotId === null ? SEMART_COLORS.orange : "#e2e8f0",
                backgroundColor: selectedSlotId === null ? SEMART_COLORS.orangeSoftBg : "#fff",
              }}
            >
              <Text
                style={{
                  fontSize: 12,
                  fontWeight: "800",
                  color: selectedSlotId === null ? SEMART_COLORS.orange : "#334155",
                }}
              >
                ⚡ ASAP (10-15 min)
              </Text>
            </TouchableOpacity>
            {deliverySlots.map((slot) => {
              const active = selectedSlotId === slot.id;
              return (
                <TouchableOpacity
                  key={slot.id}
                  onPress={() => setSelectedSlotId(slot.id)}
                  style={{
                    paddingHorizontal: 12,
                    paddingVertical: 8,
                    borderRadius: 10,
                    borderWidth: 1,
                    borderColor: active ? SEMART_COLORS.orange : "#e2e8f0",
                    backgroundColor: active ? SEMART_COLORS.orangeSoftBg : "#fff",
                  }}
                >
                  <Text
                    style={{
                      fontSize: 12,
                      fontWeight: "800",
                      color: active ? SEMART_COLORS.orange : "#334155",
                    }}
                  >
                    {slot.date} · {slot.startTime}-{slot.endTime}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </ScrollView>
        </View>

        {/* Payment Method Card */}
        <View style={styles.card}>
          <View style={styles.cardHeader}>
            <CreditCard size={18} color={SEMART_COLORS.orange} />
            <Text style={styles.cardTitle}>Pay at Delivery (COD / UPI at Door)</Text>
          </View>

          <TouchableOpacity
            style={[styles.payOption, styles.payOptionActive]}
            onPress={() => setPaymentMethod("COD")}
            activeOpacity={0.85}
            accessibilityRole="radio"
            accessibilityState={{ selected: true }}
            accessibilityLabel="Pay on delivery by cash or UPI QR at your doorstep"
          >
            <View style={[styles.radio, styles.radioSelected]}>
              <Check size={12} color="#ffffff" />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.payOptionTitle}>Cash or UPI at Doorstep</Text>
              <Text style={styles.payOptionSub}>
                Pay cash or scan our rider's UPI QR (GPay / PhonePe / Paytm) when your order arrives. No online prepayment needed.
              </Text>
            </View>
          </TouchableOpacity>
        </View>

        {/* QuickCoins Redemption Card */}
        <View style={styles.card}>
          <View style={styles.coinCardHeader}>
            <Text style={styles.cardTitle}>🪙 QuickCoins</Text>
            <View style={styles.coinBadge}>
              <Text style={styles.coinBadgeText}>{tokenBalance} coins available</Text>
            </View>
          </View>

          {tokenBalance >= 100 ? (
            <View style={styles.coinContent}>
              <Text style={styles.coinHelperText}>
                100 coins = ₹25 off · Redeem in multiples of 100
              </Text>

              {tokensApplied > 0 ? (
                <View style={styles.appliedCoinBox}>
                  <View>
                    <Text style={styles.appliedCoinTitle}>{tokensApplied} coins applied</Text>
                    <Text style={styles.appliedCoinSub}>
                      Saving {formatMoney(tokenDiscount)}
                    </Text>
                  </View>
                  <TouchableOpacity onPress={removeTokens}>
                    <Text style={styles.removeCoinText}>Remove</Text>
                  </TouchableOpacity>
                </View>
              ) : (
                <View style={styles.coinInputRow}>
                  <TextInput
                    style={styles.coinInput}
                    placeholder="e.g. 100, 200"
                    placeholderTextColor="#94a3b8"
                    keyboardType="number-pad"
                    value={tokenInput}
                    onChangeText={setTokenInput}
                  />
                  <TouchableOpacity
                    style={[
                      styles.applyCoinBtn,
                      (!tokenInput || parseInt(tokenInput, 10) < 100) && styles.applyCoinBtnDisabled,
                    ]}
                    onPress={applyTokens}
                    disabled={!tokenInput || parseInt(tokenInput, 10) < 100}
                  >
                    <Text style={styles.applyCoinBtnText}>Apply</Text>
                  </TouchableOpacity>
                </View>
              )}
            </View>
          ) : (
            <Text style={styles.coinEmptyText}>
              You need at least 100 QuickCoins to redeem. Earn 10 coins per ₹100 spent!
            </Text>
          )}
        </View>

        {/* Delivery Note */}
        <View style={styles.card}>
          <Text style={styles.inputLabel}>Delivery Instructions (Optional)</Text>
          <TextInput
            style={styles.noteInput}
            placeholder="e.g. Leave package at gate, ring doorbell"
            placeholderTextColor="#94a3b8"
            value={notes}
            onChangeText={setNotes}
          />
        </View>

        {/* Bill Summary */}
        <BillSummary
          items={items}
          products={products}
          appliedDiscount={appliedCoupon?.discount || 0}
          appliedTokenDiscount={tokenDiscount}
          appliedTokens={tokensApplied}
          deliveryFee={deliveryFee}
          freeDeliveryThreshold={freeThreshold}
          platformFee={platformFee}
        />
      </ScrollView>

      {/* Persistent Checkout Error Banner */}
      {checkoutError ? (
        <View style={styles.errorBanner}>
          <Text style={styles.errorBannerText}>{checkoutError}</Text>
        </View>
      ) : null}

      {/* Place Order Sticky Footer */}
      <View style={[styles.bottomBar, { paddingBottom: Math.max(insets.bottom, 12) }]}>
        <View style={styles.totalBox}>
          <Text style={styles.totalTitle}>Total Amount</Text>
          <Text style={styles.totalValue}>{formatMoney(grandTotal)}</Text>
        </View>

        <TouchableOpacity
          style={styles.placeOrderBtn}
          onPress={handlePlaceOrder}
          disabled={placing}
          activeOpacity={0.85}
        >
          {placing ? (
            <ActivityIndicator size="small" color="#ffffff" />
          ) : (
            <ShieldCheck size={18} color="#ffffff" />
          )}
          <Text style={styles.placeOrderBtnText}>
            {placing ? "PLACING ORDER..." : "PLACE ORDER"}
          </Text>
        </TouchableOpacity>
      </View>

      <Toast message={toastMessage} onHide={() => setToastMessage(null)} />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: "#f8fafc",
  },
  errorBanner: {
    backgroundColor: "#fef2f2",
    borderTopWidth: 1,
    borderColor: "#fecaca",
    paddingHorizontal: 16,
    paddingVertical: 10,
  },
  errorBannerText: {
    color: "#b91c1c",
    fontSize: 12,
    fontWeight: "700",
    textAlign: "center",
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: "#ffffff",
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: "#e9e9e5",
    gap: 12,
  },
  backBtn: {
    width: 44,
    height: 44,
    alignItems: "center",
    justifyContent: "center",
  },
  headerTitle: {
    fontSize: 16,
    fontWeight: "900",
    color: "#101b2d",
  },
  scrollContent: {
    padding: 12,
    paddingBottom: 100,
  },
  card: {
    backgroundColor: "#ffffff",
    borderRadius: 16,
    borderWidth: 1,
    borderColor: "#e9e9e5",
    padding: 14,
    marginBottom: 12,
  },
  cardHeader: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    marginBottom: 12,
  },
  cardTitle: {
    fontSize: 14,
    fontWeight: "900",
    color: "#101b2d",
  },
  addrBox: {
    backgroundColor: "#f8fafc",
    borderRadius: 12,
    borderWidth: 1,
    borderColor: "#e9e9e5",
    padding: 10,
    marginBottom: 8,
  },
  addrBoxSelected: {
    backgroundColor: "#fff8f3",
    borderColor: "#f65a0a",
  },
  addrRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
  },
  radio: {
    width: 20,
    height: 20,
    borderRadius: 10,
    borderWidth: 2,
    borderColor: "#cbd5e1",
    alignItems: "center",
    justifyContent: "center",
  },
  radioSelected: {
    borderColor: "#f65a0a",
    backgroundColor: "#f65a0a",
  },
  addrTextWrapper: {
    flex: 1,
  },
  addrLabel: {
    fontSize: 13,
    fontWeight: "900",
    color: "#101b2d",
  },
  addrDetail: {
    fontSize: 11,
    color: "#64748b",
    marginTop: 2,
  },
  addrPhone: {
    fontSize: 11,
    fontWeight: "700",
    color: "#f65a0a",
    marginTop: 2,
  },
  addAddrBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    paddingVertical: 10,
    borderWidth: 1.5,
    borderStyle: "dashed",
    borderColor: "#f65a0a",
    borderRadius: 12,
    backgroundColor: "#fff8f3",
    marginTop: 4,
  },
  addAddrText: {
    fontSize: 12,
    fontWeight: "900",
    color: "#f65a0a",
  },
  formContainer: {
    gap: 6,
  },
  formSectionSubtitle: {
    fontSize: 11,
    color: "#64748b",
    marginBottom: 8,
  },
  inputLabel: {
    fontSize: 11,
    fontWeight: "800",
    color: "#334155",
    marginTop: 4,
  },
  textInput: {
    backgroundColor: "#f8fafc",
    borderWidth: 1,
    borderColor: "#cbd5e1",
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 13,
    fontWeight: "600",
    color: "#101b2d",
  },
  cancelAddrBtn: {
    alignItems: "center",
    paddingVertical: 10,
    marginTop: 6,
  },
  cancelAddrText: {
    fontSize: 12,
    fontWeight: "800",
    color: "#64748b",
  },
  payOption: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    backgroundColor: "#f8fafc",
    borderWidth: 1,
    borderColor: "#e9e9e5",
    borderRadius: 12,
    padding: 12,
    marginBottom: 8,
  },
  payOptionActive: {
    backgroundColor: "#fff8f3",
    borderColor: "#f65a0a",
  },
  payOptionTitle: {
    fontSize: 13,
    fontWeight: "900",
    color: "#101b2d",
  },
  payOptionSub: {
    fontSize: 11,
    color: "#64748b",
    marginTop: 1,
  },
  noteInput: {
    backgroundColor: "#f8fafc",
    borderWidth: 1,
    borderColor: "#e9e9e5",
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 12,
    color: "#101b2d",
  },
  coinCardHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 8,
  },
  coinBadge: {
    backgroundColor: "#fff7dc",
    borderWidth: 1,
    borderColor: "#fde68a",
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 8,
  },
  coinBadgeText: {
    fontSize: 11,
    fontWeight: "900",
    color: "#b45309",
  },
  coinContent: {
    gap: 8,
  },
  coinHelperText: {
    fontSize: 11,
    color: "#64748b",
    fontWeight: "600",
  },
  appliedCoinBox: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    backgroundColor: "#fff7dc",
    borderWidth: 1,
    borderColor: "#fde68a",
    borderRadius: 10,
    padding: 10,
  },
  appliedCoinTitle: {
    fontSize: 12,
    fontWeight: "900",
    color: "#92400e",
  },
  appliedCoinSub: {
    fontSize: 11,
    fontWeight: "700",
    color: "#b45309",
    marginTop: 1,
  },
  removeCoinText: {
    fontSize: 11,
    fontWeight: "900",
    color: "#dc2626",
  },
  coinInputRow: {
    flexDirection: "row",
    gap: 8,
  },
  coinInput: {
    flex: 1,
    backgroundColor: "#f8fafc",
    borderWidth: 1,
    borderColor: "#cbd5e1",
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 8,
    fontSize: 12,
    fontWeight: "700",
    color: "#101b2d",
  },
  applyCoinBtn: {
    backgroundColor: "#d97706",
    borderRadius: 10,
    paddingHorizontal: 16,
    justifyContent: "center",
    alignItems: "center",
  },
  applyCoinBtnDisabled: {
    opacity: 0.5,
  },
  applyCoinBtnText: {
    color: "#ffffff",
    fontSize: 12,
    fontWeight: "900",
  },
  coinEmptyText: {
    fontSize: 11,
    color: "#94a3b8",
    fontWeight: "600",
  },
  bottomBar: {
    position: "absolute",
    bottom: 0,
    left: 0,
    right: 0,
    backgroundColor: "#ffffff",
    borderTopWidth: 1,
    borderTopColor: "#e9e9e5",
    paddingHorizontal: 16,
    paddingVertical: 12,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    ...SHADOWS.bar,
  },
  totalBox: {},
  totalTitle: {
    fontSize: 10,
    fontWeight: "700",
    color: "#64748b",
    textTransform: "uppercase",
  },
  totalValue: {
    ...TABULAR_NUMS,
    fontSize: 19,
    fontWeight: "900",
    color: "#f65a0a",
  },
  placeOrderBtn: {
    backgroundColor: "#f65a0a",
    borderRadius: 14,
    paddingHorizontal: 22,
    minHeight: 46,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  placeOrderBtnText: {
    color: "#ffffff",
    fontSize: 13,
    fontWeight: "900",
    letterSpacing: 0.5,
  },
});
