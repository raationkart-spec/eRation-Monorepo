import React, { useState } from "react";
import {
  View,
  Text,
  StyleSheet,
  SafeAreaView,
  ScrollView,
  TouchableOpacity,
  Modal,
  TextInput,
  Platform,
  StatusBar,
  Switch,
} from "react-native";
import { useRouter } from "expo-router";
import * as WebBrowser from "expo-web-browser";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { User, MapPin, Package, PhoneCall, LogOut, ShieldCheck, FileText, RotateCcw, Store, Plus, Check, Trash2, Pencil, ClipboardCheck, ListChecks } from "lucide-react-native";
import { GoogleSignin } from "@react-native-google-signin/google-signin";

import { useAuthStore } from "../../store/useAuthStore";
import { useShopStore } from "../../store/useShopStore";
import { api, API_BASE_URL } from "../../lib/api";
import { unregisterPushToken } from "../../lib/notifications";
import { Toast } from "../../components/Toast";

const WEB_BASE_URL = API_BASE_URL;

const LEGAL_LINKS = [
  { path: "/legal/seller-info", label: "Seller Information", Icon: Store },
  { path: "/legal/privacy", label: "Privacy Policy", Icon: ShieldCheck },
  { path: "/legal/terms", label: "Terms of Sale (COD)", Icon: FileText },
  { path: "/legal/refunds", label: "Returns & Refunds", Icon: RotateCcw },
];

export default function ProfileScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const user = useAuthStore((s) => s.user);
  const authToken = useAuthStore((s) => s.authToken);
  const tokenBalance = useAuthStore((s) => s.tokenBalance);
  const updateName = useAuthStore((s) => s.updateName);

  const topPadding = Math.max(insets.top, Platform.OS === "android" ? StatusBar.currentHeight || 28 : 12);

  const logout = useAuthStore((s) => s.logout);

  const addresses = useShopStore((s) => s.addresses);
  const addAddress = useShopStore((s) => s.addAddress);
  const deleteAddress = useShopStore((s) => s.deleteAddress);
  const setDefaultAddress = useShopStore((s) => s.setDefaultAddress);

  const [modalVisible, setModalVisible] = useState(false);
  const [editNameModalVisible, setEditNameModalVisible] = useState(false);
  const [editedName, setEditedName] = useState(user?.name || "");
  const [savingName, setSavingName] = useState(false);
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [deleteModalVisible, setDeleteModalVisible] = useState(false);
  const [deleteText, setDeleteText] = useState("");
  const [deleting, setDeleting] = useState(false);
  const [marketingOptIn, setMarketingOptIn] = useState(false);

  React.useEffect(() => {
    if (!authToken) return;
    api.getProfile(authToken).then((p) => {
      if (p && typeof p.marketingOptIn === "boolean") {
        setMarketingOptIn(p.marketingOptIn);
      }
    }).catch(() => {});
  }, [authToken]);

  const handleToggleMarketing = async (val: boolean) => {
    setMarketingOptIn(val);
    const ok = await api.updateMarketingOptIn(val, authToken);
    if (!ok) {
      setMarketingOptIn(!val);
      setToastMessage("Could not update notification preference");
    }
  };

  const handleDeleteAccount = async () => {
    if (deleteText !== "DELETE" || !authToken) return;
    setDeleting(true);
    const result = await api.deleteAccount(authToken);
    setDeleting(false);
    if (!result.success) {
      setToastMessage(result.error || "Could not delete account");
      return;
    }
    try {
      await GoogleSignin.signOut();
    } catch {
      // ignore
    }
    setDeleteModalVisible(false);
    await unregisterPushToken(authToken);
    logout();
    router.replace("/login");
  };

  // Address Form State (Empty by default)
  const [label, setLabel] = useState("Home");
  const [name, setName] = useState(user?.name || "");
  const [phone, setPhone] = useState(user?.phone || "");
  const [line1, setLine1] = useState("");
  const [landmark, setLandmark] = useState("");
  const [pincode, setPincode] = useState("734001");

  const handleSaveName = async () => {
    const clean = editedName.trim();
    if (clean.length < 2) {
      setToastMessage("Please enter at least 2 characters");
      return;
    }
    setSavingName(true);
    updateName(clean);
    if (authToken) {
      await api.updateProfileName(clean, authToken);
    }
    setSavingName(false);
    setEditNameModalVisible(false);
    setToastMessage("Name updated! ✨");
  };

  const handleSaveAddress = () => {
    if (!name.trim()) {
      setToastMessage("Please enter full name");
      return;
    }
    if (!phone.trim() || phone.trim().length < 10) {
      setToastMessage("Phone number is compulsory (at least 10 digits)");
      return;
    }
    if (!line1.trim()) {
      setToastMessage("Please enter street address");
      return;
    }
    if (!pincode.trim() || pincode.trim().length < 6) {
      setToastMessage("Please enter a valid 6-digit pincode");
      return;
    }

    addAddress({
      label: label || "Home",
      name: name.trim(),
      phone: phone.trim(),
      line1: line1.trim(),
      landmark: landmark.trim(),
      city: "Siliguri",
      state: "West Bengal",
      pincode: pincode.trim(),
      isDefault: addresses.length === 0,
    });

    setToastMessage("Address added successfully! 🏡");
    setModalVisible(false);
    setLine1("");
    setLandmark("");
  };

  return (
    <SafeAreaView style={styles.safeArea}>
      <View style={[styles.header, { paddingTop: topPadding + 6 }]}>
        <User size={20} color="#ea580c" />
        <Text style={styles.headerTitle}>Account & Profile</Text>
      </View>

      <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={styles.scrollContent}>
        {/* User Info Card */}
        <View style={styles.userCard}>
          <View style={styles.avatarCircle}>
            <Text style={styles.avatarText}>
              {user?.name ? user.name.charAt(0).toUpperCase() : user?.email ? user.email.charAt(0).toUpperCase() : "S"}
            </Text>
          </View>

          <View style={styles.userInfo}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
              <Text style={[styles.userName, { flexShrink: 1 }]} numberOfLines={1}>
                {user?.name || user?.email || user?.phone || "Semart User"}
              </Text>
              <TouchableOpacity
                onPress={() => {
                  setEditedName(user?.name || "");
                  setEditNameModalVisible(true);
                }}
                hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                accessibilityLabel="Edit Name"
                style={{
                  padding: 5,
                  borderRadius: 8,
                  backgroundColor: "#fff8f3",
                  borderWidth: 1,
                  borderColor: "#fac9ad",
                }}
              >
                <Pencil size={13} color="#f65a0a" />
              </TouchableOpacity>
            </View>
            {user?.email ? <Text style={styles.userContact}>{user.email}</Text> : null}
            {user?.phone ? <Text style={[styles.userContact, { marginTop: 2, color: "#94a3b8" }]}>📱 {user.phone}</Text> : null}
            <View style={styles.roleBadge}>
              <Text style={styles.roleText}>CUSTOMER</Text>
            </View>
          </View>
        </View>

        {/* QuickCoins Rewards Card */}
        <View style={styles.coinCard}>
          <View style={styles.coinCardHeader}>
            <View style={styles.coinTitleRow}>
              <Text style={styles.coinEmoji}>🪙</Text>
              <View>
                <Text style={styles.coinCardTitle}>QuickCoins Balance</Text>
                <Text style={styles.coinCardSub}>100 coins = ₹25 off at checkout</Text>
              </View>
            </View>
            <View style={styles.coinBalanceBadge}>
              <Text style={styles.coinBalanceText}>{tokenBalance} Coins</Text>
            </View>
          </View>
          <Text style={styles.coinRuleText}>
            Earn 10 QuickCoins for every ₹100 spent on Semart orders!
          </Text>
        </View>

        {/* Saved Addresses Section */}
        <View style={styles.sectionCard}>
          <View style={styles.sectionHeader}>
            <View style={styles.sectionHeaderLeft}>
              <MapPin size={18} color="#ea580c" />
              <Text style={styles.sectionTitle}>Saved Delivery Addresses</Text>
            </View>
            <TouchableOpacity style={styles.addAddrBtn} onPress={() => setModalVisible(true)}>
              <Plus size={14} color="#ea580c" />
              <Text style={styles.addAddrText}>Add New</Text>
            </TouchableOpacity>
          </View>

          {addresses.length > 0 ? (
            addresses.map((addr) => (
              <View key={addr.id} style={[styles.addrBox, addr.isDefault && styles.addrBoxDefault]}>
                <View style={styles.addrHeader}>
                  <View style={styles.labelRow}>
                    <Text style={styles.addrLabel}>{addr.label || "Address"}</Text>
                    {addr.isDefault ? (
                      <View style={styles.defaultBadge}>
                        <Text style={styles.defaultBadgeText}>DEFAULT</Text>
                      </View>
                    ) : null}
                  </View>

                  <View style={styles.addrActions}>
                    {!addr.isDefault ? (
                      <TouchableOpacity
                        onPress={() => setDefaultAddress(addr.id)}
                        style={styles.setDefBtn}
                      >
                        <Check size={14} color="#16a34a" />
                      </TouchableOpacity>
                    ) : null}

                    {addresses.length > 1 ? (
                      <TouchableOpacity onPress={() => deleteAddress(addr.id)}>
                        <Trash2 size={14} color="#dc2626" />
                      </TouchableOpacity>
                    ) : null}
                  </View>
                </View>

                <Text style={styles.addrName}>{addr.name} ({addr.phone})</Text>
                <Text style={styles.addrText}>
                  {addr.line1}, {addr.landmark ? `${addr.landmark}, ` : ""}{addr.city} - {addr.pincode}
                </Text>
              </View>
            ))
          ) : (
            <View style={styles.emptyAddrBox}>
              <Text style={styles.emptyAddrTitle}>No saved addresses</Text>
              <Text style={styles.emptyAddrSub}>Tap 'Add New' above to enter your delivery address.</Text>
            </View>
          )}
        </View>

        {/* Quick Links Section */}
        <View style={styles.sectionCard}>
          <TouchableOpacity
            style={styles.linkRow}
            onPress={() => router.push("/(tabs)/orders")}
          >
            <Package size={18} color="#0f172a" />
            <Text style={styles.linkText}>Order History & Live Tracking</Text>
          </TouchableOpacity>

          <View style={styles.divider} />

          <TouchableOpacity
            style={styles.linkRow}
            onPress={() => router.push("/lists" as any)}
          >
            <ListChecks size={18} color="#0f172a" />
            <Text style={styles.linkText}>My Kirana Lists</Text>
          </TouchableOpacity>

          {user?.role === "RIDER" ? (
            <>
              <View style={styles.divider} />
              <TouchableOpacity style={styles.linkRow} onPress={() => router.push("/rider")}>
                <Package size={18} color="#0f172a" />
                <Text style={styles.linkText}>Rider: my deliveries</Text>
              </TouchableOpacity>
            </>
          ) : null}

          <View style={styles.divider} />

          <View style={styles.linkRow}>
            <PhoneCall size={18} color="#0f172a" />
            <Text style={styles.linkText}>Support: Semart Siliguri</Text>
          </View>
        </View>

        {/* Staff-only hidden Stock Count entry */}
        {(user?.role === "ADMIN" || user?.role === "MANAGER") && (
          <View style={styles.sectionCard}>
            <View style={[styles.sectionHeaderLeft, { marginBottom: 6 }]}>
              <Text style={styles.sectionTitle}>Staff Tools</Text>
            </View>
            <TouchableOpacity
              style={styles.linkRow}
              onPress={() => router.push("/staff-stock-count")}
            >
              <ClipboardCheck size={18} color="#ea580c" />
              <Text style={[styles.linkText, { color: "#ea580c", fontWeight: "700" }]}>
                Staff: Stock count
              </Text>
            </TouchableOpacity>
          </View>
        )}

        {/* Legal & Support */}
        <View style={styles.sectionCard}>
          <View style={[styles.sectionHeaderLeft, { marginBottom: 6 }]}>
            <Text style={styles.sectionTitle}>Notifications</Text>
          </View>
          <View style={[styles.linkRow, { justifyContent: "space-between" }]}>
            <View style={{ flex: 1, paddingRight: 12 }}>
              <Text style={styles.linkText}>Promotional Offers & Alerts</Text>
              <Text style={{ fontSize: 12, color: "#64748b", marginTop: 2 }}>
                Receive deals & discount notifications
              </Text>
            </View>
            <Switch
              value={marketingOptIn}
              onValueChange={handleToggleMarketing}
              trackColor={{ false: "#cbd5e1", true: "#fdba74" }}
              thumbColor={marketingOptIn ? "#f65a0a" : "#f8fafc"}
            />
          </View>
        </View>

        <View style={styles.sectionCard}>
          <View style={[styles.sectionHeaderLeft, { marginBottom: 6 }]}>
            <Text style={styles.sectionTitle}>Legal & Support</Text>
          </View>
          {LEGAL_LINKS.map((item, i) => (
            <View key={item.path}>
              {i > 0 ? <View style={styles.divider} /> : null}
              <TouchableOpacity
                style={styles.linkRow}
                onPress={() => WebBrowser.openBrowserAsync(`${WEB_BASE_URL}${item.path}`)}
              >
                <item.Icon size={18} color="#0f172a" />
                <Text style={styles.linkText}>{item.label}</Text>
              </TouchableOpacity>
            </View>
          ))}
        </View>

        {/* Logout Action */}
        <TouchableOpacity
          style={styles.logoutBtn}
          onPress={async () => {
            try {
              await GoogleSignin.signOut();
            } catch {
              // Ignore if no active Google session exists
            }
            await unregisterPushToken(authToken);
            logout();
            router.replace("/login");
          }}
          activeOpacity={0.8}
        >
          <LogOut size={16} color="#dc2626" />
          <Text style={styles.logoutText}>Log Out</Text>
        </TouchableOpacity>

        <TouchableOpacity
          style={styles.deleteLink}
          onPress={() => {
            setDeleteText("");
            setDeleteModalVisible(true);
          }}
        >
          <Trash2 size={13} color="#94a3b8" />
          <Text style={styles.deleteLinkText}>Delete my account</Text>
        </TouchableOpacity>
      </ScrollView>

      {/* Add Address Modal */}
      <Modal visible={modalVisible} animationType="slide" transparent>
        <View style={styles.modalOverlay}>
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>Add Delivery Address</Text>

            <TextInput
              style={styles.input}
              placeholder="Full Name *"
              value={name}
              onChangeText={setName}
            />

            <TextInput
              style={styles.input}
              placeholder="Phone Number (Compulsory) *"
              keyboardType="phone-pad"
              maxLength={10}
              value={phone}
              onChangeText={setPhone}
            />

            <TextInput
              style={styles.input}
              placeholder="Address Label (Home / Work)"
              value={label}
              onChangeText={setLabel}
            />

            <TextInput
              style={styles.input}
              placeholder="House No., Building / Street Name *"
              value={line1}
              onChangeText={setLine1}
            />

            <TextInput
              style={styles.input}
              placeholder="Landmark (Optional)"
              value={landmark}
              onChangeText={setLandmark}
            />

            <TextInput
              style={styles.input}
              placeholder="Pincode (e.g. 734001) *"
              keyboardType="number-pad"
              maxLength={6}
              value={pincode}
              onChangeText={setPincode}
            />

            <View style={styles.modalBtnRow}>
              <TouchableOpacity
                style={styles.cancelBtn}
                onPress={() => setModalVisible(false)}
              >
                <Text style={styles.cancelBtnText}>Cancel</Text>
              </TouchableOpacity>

              <TouchableOpacity style={styles.saveBtn} onPress={handleSaveAddress}>
                <Text style={styles.saveBtnText}>Save Address</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* Delete Account Modal */}
      <Modal visible={deleteModalVisible} animationType="fade" transparent>
        <View style={styles.modalOverlay}>
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>Delete your account?</Text>
            <Text style={{ fontSize: 12, color: "#475569", marginBottom: 12, lineHeight: 18 }}>
              This permanently removes your profile, addresses and sign-in. Past orders are kept
              for accounting with your name and phone masked. This cannot be undone.
            </Text>
            <TextInput
              style={styles.input}
              placeholder="Type DELETE to confirm"
              value={deleteText}
              onChangeText={setDeleteText}
              autoCapitalize="characters"
              autoCorrect={false}
            />
            <View style={styles.modalBtnRow}>
              <TouchableOpacity
                style={styles.cancelBtn}
                onPress={() => setDeleteModalVisible(false)}
                disabled={deleting}
              >
                <Text style={styles.cancelBtnText}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.saveBtn, { backgroundColor: "#dc2626", opacity: deleteText === "DELETE" && !deleting ? 1 : 0.4 }]}
                onPress={handleDeleteAccount}
                disabled={deleteText !== "DELETE" || deleting}
              >
                <Text style={styles.saveBtnText}>{deleting ? "Deleting..." : "Delete account"}</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* Edit Name Modal */}
      <Modal visible={editNameModalVisible} animationType="fade" transparent>
        <View style={styles.modalOverlay}>
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>Edit Your Name</Text>
            <TextInput
              style={styles.input}
              placeholder="Enter your full name"
              value={editedName}
              onChangeText={setEditedName}
              autoFocus
              maxLength={60}
              returnKeyType="done"
              onSubmitEditing={handleSaveName}
            />
            <View style={styles.modalBtnRow}>
              <TouchableOpacity
                style={styles.cancelBtn}
                onPress={() => setEditNameModalVisible(false)}
                disabled={savingName}
              >
                <Text style={styles.cancelBtnText}>Cancel</Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={styles.saveBtn}
                onPress={handleSaveName}
                disabled={savingName}
              >
                <Text style={styles.saveBtnText}>
                  {savingName ? "Saving..." : "Save Name"}
                </Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      <Toast message={toastMessage} onHide={() => setToastMessage(null)} />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: "#f8fafc",
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    backgroundColor: "#ffffff",
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: "#e2e8f0",
  },
  headerTitle: {
    fontSize: 16,
    fontWeight: "900",
    color: "#0f172a",
  },
  scrollContent: {
    padding: 12,
    paddingBottom: 40,
  },
  userCard: {
    backgroundColor: "#ffffff",
    borderRadius: 16,
    borderWidth: 1,
    borderColor: "#e2e8f0",
    padding: 16,
    flexDirection: "row",
    alignItems: "center",
    gap: 14,
    marginBottom: 12,
  },
  avatarCircle: {
    width: 54,
    height: 54,
    borderRadius: 27,
    backgroundColor: "#ea580c",
    alignItems: "center",
    justifyContent: "center",
  },
  avatarText: {
    color: "#ffffff",
    fontSize: 22,
    fontWeight: "900",
  },
  userInfo: {
    flex: 1,
  },
  userName: {
    fontSize: 16,
    fontWeight: "900",
    color: "#0f172a",
  },
  userContact: {
    fontSize: 12,
    color: "#64748b",
    marginTop: 2,
  },
  roleBadge: {
    alignSelf: "flex-start",
    backgroundColor: "#fff7ed",
    borderWidth: 1,
    borderColor: "#ffedd5",
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 6,
    marginTop: 4,
  },
  roleText: {
    fontSize: 9,
    fontWeight: "900",
    color: "#ea580c",
  },
  coinCard: {
    backgroundColor: "#fffbeb",
    borderWidth: 1,
    borderColor: "#fde68a",
    borderRadius: 16,
    padding: 14,
    marginBottom: 12,
  },
  coinCardHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 8,
  },
  coinTitleRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  coinEmoji: {
    fontSize: 22,
  },
  coinCardTitle: {
    fontSize: 14,
    fontWeight: "900",
    color: "#92400e",
  },
  coinCardSub: {
    fontSize: 10,
    fontWeight: "700",
    color: "#b45309",
    marginTop: 1,
  },
  coinBalanceBadge: {
    backgroundColor: "#fef3c7",
    borderWidth: 1,
    borderColor: "#fcd34d",
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 10,
  },
  coinBalanceText: {
    fontSize: 12,
    fontWeight: "900",
    color: "#b45309",
  },
  coinRuleText: {
    fontSize: 11,
    color: "#78350f",
    fontWeight: "600",
  },
  sectionCard: {
    backgroundColor: "#ffffff",
    borderRadius: 16,
    borderWidth: 1,
    borderColor: "#e2e8f0",
    padding: 14,
    marginBottom: 12,
  },
  sectionHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 12,
  },
  sectionHeaderLeft: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  sectionTitle: {
    fontSize: 14,
    fontWeight: "900",
    color: "#0f172a",
  },
  addAddrBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 2,
  },
  addAddrText: {
    fontSize: 11,
    fontWeight: "900",
    color: "#ea580c",
  },
  emptyAddrBox: {
    paddingVertical: 16,
    alignItems: "center",
  },
  emptyAddrTitle: {
    fontSize: 13,
    fontWeight: "800",
    color: "#475569",
  },
  emptyAddrSub: {
    fontSize: 11,
    color: "#94a3b8",
    marginTop: 2,
  },
  addrBox: {
    backgroundColor: "#f8fafc",
    borderRadius: 12,
    padding: 10,
    borderWidth: 1,
    borderColor: "#e2e8f0",
    marginBottom: 8,
  },
  addrBoxDefault: {
    borderColor: "#ea580c",
    backgroundColor: "#fff7ed",
  },
  addrHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 4,
  },
  labelRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  addrLabel: {
    fontSize: 12,
    fontWeight: "900",
    color: "#0f172a",
  },
  defaultBadge: {
    backgroundColor: "#16a34a",
    paddingHorizontal: 4,
    paddingVertical: 1,
    borderRadius: 4,
  },
  defaultBadgeText: {
    color: "#ffffff",
    fontSize: 8,
    fontWeight: "900",
  },
  addrActions: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
  },
  setDefBtn: {
    padding: 2,
  },
  addrName: {
    fontSize: 11,
    fontWeight: "700",
    color: "#334155",
  },
  addrText: {
    fontSize: 11,
    color: "#64748b",
    marginTop: 2,
  },
  linkRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingVertical: 8,
  },
  linkText: {
    fontSize: 13,
    fontWeight: "700",
    color: "#0f172a",
  },
  divider: {
    height: 1,
    backgroundColor: "#f1f5f9",
    marginVertical: 4,
  },
  deleteLink: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    paddingVertical: 14,
  },
  deleteLinkText: {
    color: "#94a3b8",
    fontSize: 12,
    fontWeight: "700",
  },
  logoutBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "#fef2f2",
    borderWidth: 1,
    borderColor: "#fecaca",
    borderRadius: 14,
    paddingVertical: 14,
    gap: 8,
    marginTop: 8,
  },
  logoutText: {
    color: "#dc2626",
    fontSize: 13,
    fontWeight: "900",
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: "rgba(15, 23, 42, 0.6)",
    justifyContent: "center",
    padding: 20,
  },
  modalCard: {
    backgroundColor: "#ffffff",
    borderRadius: 20,
    padding: 20,
  },
  modalTitle: {
    fontSize: 16,
    fontWeight: "900",
    color: "#0f172a",
    marginBottom: 14,
  },
  input: {
    backgroundColor: "#f8fafc",
    borderWidth: 1,
    borderColor: "#e2e8f0",
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 13,
    fontWeight: "600",
    color: "#0f172a",
    marginBottom: 10,
  },
  modalBtnRow: {
    flexDirection: "row",
    justifyContent: "flex-end",
    gap: 8,
    marginTop: 10,
  },
  cancelBtn: {
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 10,
    backgroundColor: "#f1f5f9",
  },
  cancelBtnText: {
    color: "#64748b",
    fontSize: 12,
    fontWeight: "800",
  },
  saveBtn: {
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 10,
    backgroundColor: "#ea580c",
  },
  saveBtnText: {
    color: "#ffffff",
    fontSize: 12,
    fontWeight: "900",
  },
});
