import React from "react";
import { View, Text, StyleSheet } from "react-native";
import { CheckCircle2, Clock, Truck, Package, XCircle } from "lucide-react-native";
import type { OrderStatus, OrderStatusEvent } from "../lib/types";
import { formatDate } from "../lib/format";
import { SEMART_COLORS, RADII, SPACING, SHADOWS } from "../lib/theme";

interface OrderStatusTimelineProps {
  status: OrderStatus;
  statusHistory?: OrderStatusEvent[];
}

const STEPS: { key: OrderStatus; title: string; desc: string; icon: any }[] = [
  { key: "PLACED", title: "Order Placed", desc: "Received by Semart store", icon: Clock },
  { key: "CONFIRMED", title: "Order Confirmed", desc: "Accepted by store manager", icon: CheckCircle2 },
  { key: "PACKED", title: "Packed", desc: "Items packed & ready for pickup", icon: Package },
  { key: "OUT_FOR_DELIVERY", title: "Out for Delivery", desc: "Rider is on the way", icon: Truck },
  { key: "DELIVERED", title: "Delivered", desc: "Handed over to you", icon: CheckCircle2 },
];

export function OrderStatusTimeline({ status, statusHistory = [] }: OrderStatusTimelineProps) {
  if (status === "CANCELLED") {
    return (
      <View style={[styles.container, styles.cancelledContainer]}>
        <XCircle size={24} color={SEMART_COLORS.red} />
        <View style={styles.textWrapper}>
          <Text style={styles.cancelledTitle}>Order Cancelled</Text>
          <Text style={styles.cancelledDesc}>
            This order was cancelled. Any redeemed QuickCoins have been restored.
          </Text>
        </View>
      </View>
    );
  }

  const currentIndex = Math.max(0, STEPS.findIndex((s) => s.key === status));

  return (
    <View style={styles.container}>
      <Text style={styles.title}>Order Progress</Text>

      <View style={styles.timeline}>
        {STEPS.map((step, idx) => {
          const isDone = idx <= currentIndex;
          const isCurrent = idx === currentIndex;
          const Icon = step.icon;
          const historyItem = statusHistory.find((h) => h.status === step.key);

          return (
            <View key={step.key} style={styles.stepRow}>
              <View style={styles.leftCol}>
                <View
                  style={[
                    styles.iconCircle,
                    isDone && styles.iconCircleDone,
                    isCurrent && styles.iconCircleCurrent,
                  ]}
                >
                  <Icon
                    size={14}
                    color={isDone ? SEMART_COLORS.white : SEMART_COLORS.subtle}
                  />
                </View>
                {idx < STEPS.length - 1 ? (
                  <View
                    style={[
                      styles.connectorLine,
                      idx < currentIndex && styles.connectorLineDone,
                    ]}
                  />
                ) : null}
              </View>

              <View style={styles.rightCol}>
                <View style={styles.stepTitleRow}>
                  <Text style={[styles.stepTitle, isDone && styles.stepTitleDone]}>
                    {step.title}
                  </Text>
                  {isCurrent ? (
                    <View style={styles.currentBadge}>
                      <Text style={styles.currentBadgeText}>CURRENT</Text>
                    </View>
                  ) : null}
                </View>
                <Text style={styles.stepDesc}>{step.desc}</Text>
                {historyItem ? (
                  <Text style={styles.timeText}>{formatDate(historyItem.at)}</Text>
                ) : null}
              </View>
            </View>
          );
        })}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    backgroundColor: SEMART_COLORS.white,
    borderRadius: RADII.lg,
    borderWidth: 1,
    borderColor: SEMART_COLORS.line,
    padding: SPACING.lg,
    marginVertical: SPACING.sm,
    ...SHADOWS.card,
  },
  cancelledContainer: {
    backgroundColor: SEMART_COLORS.redBg,
    borderColor: SEMART_COLORS.redBorder,
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
  },
  textWrapper: {
    flex: 1,
  },
  cancelledTitle: {
    fontSize: 15,
    fontWeight: "900",
    color: "#991b1b",
  },
  cancelledDesc: {
    fontSize: 12,
    color: SEMART_COLORS.red,
    marginTop: 2,
    lineHeight: 17,
  },
  title: {
    fontSize: 15,
    fontWeight: "900",
    color: SEMART_COLORS.navy,
    marginBottom: SPACING.lg,
  },
  timeline: {
    paddingLeft: 4,
  },
  stepRow: {
    flexDirection: "row",
    minHeight: 54,
  },
  leftCol: {
    alignItems: "center",
    marginRight: 12,
  },
  iconCircle: {
    width: 26,
    height: 26,
    borderRadius: 13,
    backgroundColor: SEMART_COLORS.borderLight,
    alignItems: "center",
    justifyContent: "center",
    zIndex: 2,
  },
  iconCircleDone: {
    backgroundColor: SEMART_COLORS.orange,
  },
  iconCircleCurrent: {
    backgroundColor: SEMART_COLORS.orangeDark,
    borderWidth: 3,
    borderColor: SEMART_COLORS.orangeSoftBorder,
  },
  connectorLine: {
    flex: 1,
    width: 2,
    backgroundColor: SEMART_COLORS.line,
    marginVertical: 2,
  },
  connectorLineDone: {
    backgroundColor: SEMART_COLORS.orange,
  },
  rightCol: {
    flex: 1,
    paddingBottom: SPACING.lg,
  },
  stepTitleRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  stepTitle: {
    fontSize: 13.5,
    fontWeight: "700",
    color: SEMART_COLORS.muted,
  },
  stepTitleDone: {
    color: SEMART_COLORS.navy,
    fontWeight: "900",
  },
  currentBadge: {
    backgroundColor: SEMART_COLORS.orangeSoftBg,
    borderWidth: 1,
    borderColor: SEMART_COLORS.orangeSoftBorder,
    paddingHorizontal: 6,
    paddingVertical: 1,
    borderRadius: RADII.xs,
  },
  currentBadgeText: {
    fontSize: 9,
    fontWeight: "900",
    color: SEMART_COLORS.orange,
  },
  stepDesc: {
    fontSize: 11.5,
    color: SEMART_COLORS.muted,
    marginTop: 2,
  },
  timeText: {
    fontSize: 10.5,
    fontWeight: "700",
    color: SEMART_COLORS.orange,
    marginTop: 3,
  },
});
