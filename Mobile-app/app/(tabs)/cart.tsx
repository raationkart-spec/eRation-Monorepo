import React, { useState, useEffect } from "react";
import {
  View,
  Text,
  StyleSheet,
  SafeAreaView,
  ScrollView,
  TouchableOpacity,
  TextInput,
  Platform,
  StatusBar,
} from "react-native";
import { Image } from "expo-image";
import { useRouter } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { ShoppingBag, Tag, Trash2, ArrowRight, Plus, Minus } from "lucide-react-native";

import { useCartStore } from "../../store/useCartStore";
import { useShopStore } from "../../store/useShopStore";
import { BillSummary } from "../../components/BillSummary";
import { Toast } from "../../components/Toast";

import { api } from "../../lib/api";
import {
  formatCartQty,
  formatMoney,
  formatProductUnit,
  getProductAvailableStock,
  getProductMaxCartQty,
  getProductStep,
} from "../../lib/format";
import { SEMART_COLORS, SPACING, RADII, SHADOWS, TABULAR_NUMS } from "../../lib/theme";
import type { Product, Coupon } from "../../lib/types";

export default function CartScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const items = useCartStore((s) => s.items);

  const topPadding = Math.max(
    insets.top,
    Platform.OS === "android" ? StatusBar.currentHeight || 28 : 12
  );

  const setQty = useCartStore((s) => s.setQty);
  const clear = useCartStore((s) => s.clear);
  const syncStockLimits = useCartStore((s) => s.syncStockLimits);

  const appliedCoupon = useShopStore((s) => s.appliedCoupon);
  const setAppliedCoupon = useShopStore((s) => s.setAppliedCoupon);

  const [products, setProducts] = useState<Product[]>([]);
  const [coupons, setCoupons] = useState<Coupon[]>([]);
  const [couponCodeInput, setCouponCodeInput] = useState("");
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [storeFees, setStoreFees] = useState({
    deliveryFee: 3900,
    freeThreshold: 39900,
    platformFee: 200,
  });

  useEffect(() => {
    async function loadData() {
      try {
        const [prodsRes, couponsRes, cfg] = await Promise.all([
          api.getProducts(),
          api.getCoupons(),
          api.getConfig(),
        ]);
        setProducts(prodsRes);
        syncStockLimits(prodsRes);
        setCoupons(couponsRes);
        if (cfg) {
          setStoreFees({
            deliveryFee: cfg.deliveryFee ?? 3900,
            freeThreshold: cfg.freeDeliveryThreshold ?? 39900,
            platformFee: cfg.platformFee ?? 200,
          });
        }
      } catch (e) {
        console.log("Error loading cart metadata:", e);
      }
    }
    loadData();
  }, []);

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

  // Auto-clear stale coupon if cart subtotal drops below coupon minimum
  useEffect(() => {
    if (!appliedCoupon || coupons.length === 0) return;
    const match = coupons.find((c) => c.code === appliedCoupon.code);
    if (match && itemTotal < match.minOrderValue) {
      setAppliedCoupon(null);
      setToastMessage(
        `Removed ${appliedCoupon.code} (minimum order ${formatMoney(match.minOrderValue)})`
      );
    }
  }, [itemTotal, appliedCoupon, coupons, setAppliedCoupon]);

  const handleApplyCoupon = () => {
    const code = couponCodeInput.trim().toUpperCase();
    if (!code) return;

    const coupon = coupons.find((c) => c.code === code && c.isActive);
    if (!coupon) {
      setToastMessage("Invalid coupon code");
      return;
    }

    if (coupon.expiresAt && new Date(coupon.expiresAt).getTime() < Date.now()) {
      setToastMessage(`Coupon ${code} has expired`);
      return;
    }

    if (coupon.usageLimit && coupon.usedCount >= coupon.usageLimit) {
      setToastMessage(`Coupon ${code} usage limit reached`);
      return;
    }

    if (itemTotal < coupon.minOrderValue) {
      setToastMessage(
        `Minimum order value for ${code} is ${formatMoney(coupon.minOrderValue)}`
      );
      return;
    }

    let discount = 0;
    if (coupon.discountType === "FLAT") {
      discount = coupon.discountValue;
    } else {
      discount = Math.round((itemTotal * coupon.discountValue) / 100);
      if (coupon.maxDiscount && discount > coupon.maxDiscount) {
        discount = coupon.maxDiscount;
      }
    }

    setAppliedCoupon({ code: coupon.code, discount });
    setToastMessage(`Applied ${coupon.code}! You saved ${formatMoney(discount)}`);
    setCouponCodeInput("");
  };

  if (items.length === 0 || (cartProductMap.length === 0 && products.length > 0)) {
    return (
      <SafeAreaView style={styles.safeArea}>
        <View style={styles.emptyContainer}>
          <View style={styles.emptyIconCircle}>
            <ShoppingBag size={44} color={SEMART_COLORS.orange} />
          </View>
          <Text style={styles.emptyTitle}>Cart khaali hai</Text>
          <Text style={styles.emptySubtitle}>
            Fresh groceries, dairy, aur daily essentials bas 10 min mein — abhi kuch add karo!
          </Text>
          <TouchableOpacity
            style={styles.browseBtn}
            onPress={() => {
              if (items.length > 0) clear();
              router.push("/(tabs)");
            }}
            activeOpacity={0.85}
            accessibilityRole="button"
            accessibilityLabel="Start shopping"
          >
            <Text style={styles.browseBtnText}>START SHOPPING</Text>
          </TouchableOpacity>
        </View>
      </SafeAreaView>
    );
  }

  const deliveryFee = storeFees.deliveryFee;
  const freeThreshold = storeFees.freeThreshold;
  const platformFee = storeFees.platformFee;
  const isFreeDelivery = itemTotal >= freeThreshold;
  const potentialCoins = Math.floor(itemTotal / 1000);
  const grandTotal = Math.max(
    0,
    itemTotal + (isFreeDelivery ? 0 : deliveryFee) + platformFee - (appliedCoupon?.discount || 0)
  );

  return (
    <SafeAreaView style={styles.safeArea}>
      <View style={[styles.header, { paddingTop: topPadding + 6 }]}>
        <View style={styles.headerTitleRow}>
          <ShoppingBag size={20} color={SEMART_COLORS.orange} />
          <Text style={styles.headerTitle}>
            Shopping Cart ({cartProductMap.length})
          </Text>
        </View>
        <TouchableOpacity
          onPress={clear}
          activeOpacity={0.7}
          style={styles.clearBtn}
          accessibilityRole="button"
          accessibilityLabel="Clear cart"
        >
          <Text style={styles.clearText}>Clear</Text>
        </TouchableOpacity>
      </View>

      <ScrollView
        showsVerticalScrollIndicator={false}
        contentContainerStyle={styles.scrollContent}
      >
        {/* Cart Item Cards */}
        <View style={styles.itemsCard}>
          {cartProductMap.map(({ item, product }, idx) => {
            const price = item.overridePrice ?? product.price;
            const step = getProductStep(product);
            const maxStock = getProductMaxCartQty(product);
            const available = getProductAvailableStock(product);
            const atMaxStock = item.quantity + 1e-6 >= maxStock;
            const linePrice = Math.round(price * item.quantity);
            const isLast = idx === cartProductMap.length - 1;

            return (
              <View
                key={product.id}
                style={[styles.cartRow, isLast && styles.cartRowLast]}
              >
                <View style={styles.itemImageWrapper}>
                  {product.imageUrl ? (
                    <Image
                      source={{ uri: product.imageUrl }}
                      style={styles.itemImage}
                      contentFit="contain"
                      cachePolicy="memory-disk"
                    />
                  ) : product.emoji ? (
                    <Text style={styles.itemEmoji}>{product.emoji}</Text>
                  ) : (
                    <ShoppingBag size={22} color={SEMART_COLORS.subtle} />
                  )}
                </View>

                <View style={styles.itemDetails}>
                  <Text style={styles.itemName} numberOfLines={1}>
                    {product.name}
                  </Text>
                  <Text style={styles.itemUnit}>{formatProductUnit(product)}</Text>
                  <Text style={styles.itemPrice}>{formatMoney(linePrice)}</Text>
                  {atMaxStock &&
                  (typeof product.stockQty === "number" ||
                    typeof product.stockMilli === "number") ? (
                    <Text style={styles.maxStockText}>
                      Max available: {product.isLoose ? available : Math.floor(available)}
                    </Text>
                  ) : null}
                </View>

                <View style={styles.stepperBox}>
                  <TouchableOpacity
                    style={styles.stepBtn}
                    onPress={() => setQty(product.id, item.quantity - step, product)}
                    hitSlop={{ top: 8, bottom: 8, left: 6, right: 4 }}
                    accessibilityRole="button"
                    accessibilityLabel={`Decrease quantity of ${product.name}`}
                  >
                    <Minus size={14} color={SEMART_COLORS.white} strokeWidth={2.8} />
                  </TouchableOpacity>
                  <Text style={styles.quantityNum}>
                    {formatCartQty(item.quantity, product)}
                  </Text>
                  <TouchableOpacity
                    style={[styles.stepBtn, atMaxStock && { opacity: 0.35 }]}
                    onPress={() => {
                      if (atMaxStock) {
                        setToastMessage(`Only ${maxStock} available in stock`);
                        return;
                      }
                      setQty(product.id, Math.min(maxStock, item.quantity + step), product);
                    }}
                    hitSlop={{ top: 8, bottom: 8, left: 4, right: 6 }}
                    accessibilityRole="button"
                    accessibilityLabel={`Increase quantity of ${product.name}`}
                  >
                    <Plus size={14} color={SEMART_COLORS.white} strokeWidth={2.8} />
                  </TouchableOpacity>
                </View>
              </View>
            );
          })}
        </View>

        {/* QuickCoins Earn Banner */}
        {itemTotal > 0 && potentialCoins > 0 ? (
          <View style={styles.coinBanner}>
            <Text style={styles.coinBannerText}>
              🪙 Earn {potentialCoins} QuickCoins on this order!
            </Text>
          </View>
        ) : null}

        {/* Coupons Box */}
        <View style={styles.couponCard}>
          <View style={styles.couponHeader}>
            <Tag size={16} color={SEMART_COLORS.orange} />
            <Text style={styles.couponTitle}>Apply Coupon Code</Text>
          </View>

          {appliedCoupon ? (
            <View style={styles.appliedBanner}>
              <View>
                <Text style={styles.appliedCode}>{appliedCoupon.code} Applied!</Text>
                <Text style={styles.appliedSavings}>
                  Saved {formatMoney(appliedCoupon.discount)}
                </Text>
              </View>
              <TouchableOpacity
                onPress={() => setAppliedCoupon(null)}
                style={styles.removeCouponBtn}
                accessibilityRole="button"
                accessibilityLabel="Remove coupon"
              >
                <Trash2 size={16} color={SEMART_COLORS.red} />
              </TouchableOpacity>
            </View>
          ) : (
            <View style={styles.couponInputRow}>
              <TextInput
                style={styles.couponInput}
                placeholder="Try WELCOME20 or QUICK50"
                placeholderTextColor={SEMART_COLORS.subtle}
                autoCapitalize="characters"
                value={couponCodeInput}
                onChangeText={setCouponCodeInput}
                accessibilityLabel="Coupon code input"
              />
              <TouchableOpacity
                style={styles.applyCouponBtn}
                onPress={handleApplyCoupon}
                accessibilityRole="button"
                accessibilityLabel="Apply coupon"
              >
                <Text style={styles.applyCouponBtnText}>Apply</Text>
              </TouchableOpacity>
            </View>
          )}
        </View>

        {/* Bill Summary */}
        <BillSummary
          items={items}
          products={products}
          appliedDiscount={appliedCoupon?.discount || 0}
          deliveryFee={deliveryFee}
          freeDeliveryThreshold={freeThreshold}
          platformFee={platformFee}
        />
      </ScrollView>

      {/* Sticky Bottom Bar */}
      <View style={styles.bottomBar}>
        <View style={styles.totalBox}>
          <Text style={styles.totalTitle}>Grand Total</Text>
          <Text style={styles.totalValue}>{formatMoney(grandTotal)}</Text>
        </View>

        <TouchableOpacity
          style={[
            styles.checkoutBtn,
            (cartProductMap.length === 0 || itemTotal <= 0) && { opacity: 0.5 },
          ]}
          onPress={() => {
            if (cartProductMap.length === 0 || itemTotal <= 0) {
              setToastMessage("Cart khaali hai");
              return;
            }
            router.push("/checkout");
          }}
          disabled={cartProductMap.length === 0 || itemTotal <= 0}
          activeOpacity={0.85}
          accessibilityRole="button"
          accessibilityLabel={`Proceed to checkout, total ${formatMoney(grandTotal)}`}
        >
          <Text style={styles.checkoutBtnText}>CHECKOUT</Text>
          <ArrowRight size={16} color={SEMART_COLORS.white} />
        </TouchableOpacity>
      </View>

      <Toast message={toastMessage} onHide={() => setToastMessage(null)} />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: SEMART_COLORS.surface,
  },
  emptyContainer: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    padding: 32,
  },
  emptyIconCircle: {
    width: 90,
    height: 90,
    borderRadius: 45,
    backgroundColor: SEMART_COLORS.orangeSoftBg,
    borderWidth: 1,
    borderColor: SEMART_COLORS.orangeSoftBorder,
    alignItems: "center",
    justifyContent: "center",
    marginBottom: SPACING.lg,
  },
  emptyTitle: {
    fontSize: 20,
    fontWeight: "900",
    color: SEMART_COLORS.navy,
  },
  emptySubtitle: {
    fontSize: 13.5,
    color: SEMART_COLORS.muted,
    textAlign: "center",
    marginTop: 6,
    marginBottom: 20,
    lineHeight: 20,
  },
  browseBtn: {
    backgroundColor: SEMART_COLORS.orange,
    borderRadius: RADII.md + 2,
    paddingHorizontal: 24,
    minHeight: 48,
    justifyContent: "center",
    alignItems: "center",
  },
  browseBtnText: {
    color: SEMART_COLORS.white,
    fontSize: 13.5,
    fontWeight: "900",
  },
  header: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    backgroundColor: SEMART_COLORS.white,
    paddingHorizontal: SPACING.lg,
    paddingVertical: SPACING.md,
    borderBottomWidth: 1,
    borderBottomColor: SEMART_COLORS.line,
  },
  headerTitleRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: SPACING.sm,
  },
  headerTitle: {
    fontSize: 16,
    fontWeight: "900",
    color: SEMART_COLORS.navy,
  },
  clearBtn: {
    minHeight: 36,
    minWidth: 44,
    alignItems: "flex-end",
    justifyContent: "center",
  },
  clearText: {
    fontSize: 12.5,
    fontWeight: "800",
    color: SEMART_COLORS.red,
  },
  scrollContent: {
    padding: SPACING.md,
    paddingBottom: 110,
  },
  itemsCard: {
    backgroundColor: SEMART_COLORS.white,
    borderRadius: RADII.lg,
    borderWidth: 1,
    borderColor: SEMART_COLORS.line,
    paddingHorizontal: SPACING.md,
    ...SHADOWS.card,
  },
  cartRow: {
    flexDirection: "row",
    alignItems: "center",
    paddingVertical: SPACING.md,
    borderBottomWidth: 1,
    borderBottomColor: SEMART_COLORS.borderLight,
  },
  cartRowLast: {
    borderBottomWidth: 0,
  },
  itemImageWrapper: {
    width: 50,
    height: 50,
    borderRadius: RADII.sm + 2,
    backgroundColor: SEMART_COLORS.imageWell,
    alignItems: "center",
    justifyContent: "center",
    marginRight: 10,
  },
  itemImage: {
    width: "82%",
    height: "82%",
  },
  itemEmoji: {
    fontSize: 24,
  },
  itemDetails: {
    flex: 1,
    paddingRight: 8,
  },
  itemName: {
    fontSize: 13.5,
    fontWeight: "800",
    color: SEMART_COLORS.navy,
  },
  itemUnit: {
    fontSize: 11,
    fontWeight: "600",
    color: SEMART_COLORS.muted,
    marginTop: 1,
  },
  itemPrice: {
    ...TABULAR_NUMS,
    fontSize: 13.5,
    fontWeight: "900",
    color: SEMART_COLORS.orange,
    marginTop: 2,
  },
  maxStockText: {
    fontSize: 10,
    fontWeight: "700",
    color: SEMART_COLORS.amber,
    marginTop: 2,
  },
  stepperBox: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: SEMART_COLORS.orange,
    borderRadius: RADII.sm + 2,
    height: 34,
    paddingHorizontal: 4,
  },
  stepBtn: {
    width: 28,
    height: 30,
    alignItems: "center",
    justifyContent: "center",
  },
  quantityNum: {
    ...TABULAR_NUMS,
    color: SEMART_COLORS.white,
    fontSize: 12.5,
    fontWeight: "900",
    paddingHorizontal: 6,
  },
  couponCard: {
    backgroundColor: SEMART_COLORS.white,
    borderRadius: RADII.lg,
    borderWidth: 1,
    borderColor: SEMART_COLORS.line,
    padding: 14,
    marginVertical: SPACING.sm,
    ...SHADOWS.card,
  },
  coinBanner: {
    backgroundColor: SEMART_COLORS.rewardBg,
    borderWidth: 1,
    borderColor: SEMART_COLORS.rewardBorder,
    borderRadius: RADII.md + 2,
    padding: SPACING.md,
    marginTop: 10,
    alignItems: "center",
    justifyContent: "center",
  },
  coinBannerText: {
    color: SEMART_COLORS.rewardText,
    fontSize: 12.5,
    fontWeight: "900",
    letterSpacing: 0.2,
  },
  couponHeader: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    marginBottom: 10,
  },
  couponTitle: {
    fontSize: 14,
    fontWeight: "900",
    color: SEMART_COLORS.navy,
  },
  appliedBanner: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    backgroundColor: SEMART_COLORS.greenBg,
    borderWidth: 1,
    borderColor: SEMART_COLORS.greenBorder,
    padding: 10,
    borderRadius: RADII.sm + 2,
  },
  appliedCode: {
    fontSize: 12.5,
    fontWeight: "900",
    color: SEMART_COLORS.green,
  },
  appliedSavings: {
    ...TABULAR_NUMS,
    fontSize: 11,
    fontWeight: "700",
    color: SEMART_COLORS.green,
  },
  removeCouponBtn: {
    width: 40,
    height: 40,
    alignItems: "center",
    justifyContent: "center",
  },
  couponInputRow: {
    flexDirection: "row",
    gap: SPACING.sm,
  },
  couponInput: {
    flex: 1,
    backgroundColor: SEMART_COLORS.surface,
    borderWidth: 1,
    borderColor: SEMART_COLORS.line,
    borderRadius: RADII.sm + 2,
    paddingHorizontal: 12,
    minHeight: 44,
    fontSize: 12.5,
    fontWeight: "700",
    color: SEMART_COLORS.navy,
  },
  applyCouponBtn: {
    backgroundColor: SEMART_COLORS.orange,
    borderRadius: RADII.sm + 2,
    paddingHorizontal: 18,
    minHeight: 44,
    justifyContent: "center",
    alignItems: "center",
  },
  applyCouponBtnText: {
    color: SEMART_COLORS.white,
    fontSize: 12.5,
    fontWeight: "900",
  },
  bottomBar: {
    position: "absolute",
    bottom: 0,
    left: 0,
    right: 0,
    backgroundColor: SEMART_COLORS.white,
    borderTopWidth: 1,
    borderTopColor: SEMART_COLORS.line,
    paddingHorizontal: SPACING.lg,
    paddingVertical: SPACING.md,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    ...SHADOWS.bar,
  },
  totalBox: {},
  totalTitle: {
    fontSize: 10.5,
    fontWeight: "700",
    color: SEMART_COLORS.muted,
    textTransform: "uppercase",
  },
  totalValue: {
    ...TABULAR_NUMS,
    fontSize: 19,
    fontWeight: "900",
    color: SEMART_COLORS.orange,
  },
  checkoutBtn: {
    backgroundColor: SEMART_COLORS.orange,
    borderRadius: RADII.md + 2,
    paddingHorizontal: 22,
    minHeight: 46,
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  checkoutBtnText: {
    color: SEMART_COLORS.white,
    fontSize: 13.5,
    fontWeight: "900",
    letterSpacing: 0.5,
  },
});
