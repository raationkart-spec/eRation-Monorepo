"use client";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import {
  LayoutDashboard,
  Package,
  FolderTree,
  ShoppingBag,
  Tag,
  Image as ImageIcon,
  Settings,
  Menu,
  ExternalLink,
  LogOut,
  Shield,
  Zap,
  UtensilsCrossed,
  Monitor,
  Users,
  Boxes,
  BarChart3,
  FileBarChart,
  Contact,
  Truck,
  ClipboardCheck,
  CalendarClock,
  Barcode,
  ClipboardList,
  Bike,
} from "lucide-react";
import clsx from "clsx";
import { useSession, signOut } from "next-auth/react";
import { ToastHost } from "@/components/toast";
import { useAuth, useCatalog } from "@/lib/store";
import { useHydrated } from "@/lib/useHydrated";
import { useNewOrderAlerts } from "@/lib/useNewOrderAlerts";
import { AdminDashboardSkeleton } from "@/components/skeletons";
import StoreOpenToggle from "@/components/admin/StoreOpenToggle";

const getNavForRole = (userRole?: string) => {
  if (userRole === "CASHIER") {
    return [
      { href: "/admin/pos", label: "POS Counter", icon: Monitor },
    ];
  }

  const items = [
    { href: "/admin", label: "Dashboard", icon: LayoutDashboard, exact: true },
    { href: "/admin/pos", label: "POS Counter", icon: Monitor },
    { href: "/admin/inventory", label: "Inventory & Ledger", icon: Boxes },
    { href: "/admin/stock-audit", label: "Stock Audit", icon: ClipboardCheck },
    { href: "/admin/expiry", label: "Expiry", icon: CalendarClock },
    { href: "/admin/labels", label: "Labels", icon: Barcode },
    { href: "/admin/products", label: "Products", icon: Package },
    { href: "/admin/categories", label: "Categories", icon: FolderTree },
    { href: "/admin/discounts", label: "Discounts & Coupons", icon: Tag },
    { href: "/admin/flash-deals", label: "Flash Deals", icon: Zap },
    { href: "/admin/bundles", label: "Bundles", icon: UtensilsCrossed },
    { href: "/admin/orders", label: "Orders", icon: ShoppingBag },
    { href: "/admin/parties", label: "Parties / Khata", icon: Contact },
    { href: "/admin/purchases", label: "Purchases", icon: Truck },
    { href: "/admin/purchase-orders", label: "Purchase Orders", icon: ClipboardList },
    { href: "/admin/riders", label: "Riders & COD", icon: Bike },
    { href: "/admin/banners", label: "Banners", icon: ImageIcon },
    { href: "/admin/reports", label: "Daily Reports", icon: BarChart3, exact: true },
    { href: "/admin/reports/v2", label: "Reports", icon: FileBarChart },
  ];

  if (userRole === "ADMIN") {
    items.push({ href: "/admin/staff", label: "Staff Management", icon: Users });
    items.push({ href: "/admin/settings", label: "Settings", icon: Settings });
  }

  return items;
};

export default function AdminLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const hydrated = useHydrated();
  const { data: session, status } = useSession();
  const user = useAuth((s) => s.user);
  const logout = useAuth((s) => s.logout);
  const config = useCatalog((s) => s.config);
  const isStoreOpen = (config as any).isStoreOpen !== false;

  const isLoginPage = pathname === "/admin/login";
  const isPosPage = pathname === "/admin/pos";
  const liveRole = user?.role || (session?.user as any)?.role;
  const lastRoleRef = useRef<string | undefined>(undefined);
  if (liveRole) {
    lastRoleRef.current = liveRole;
  }
  const role = liveRole || (status === "loading" ? lastRoleRef.current : undefined);
  const isAdminOrManager = role === "ADMIN" || role === "MANAGER";
  const hasAccess = isAdminOrManager || (isPosPage && role === "CASHIER");

  useNewOrderAlerts(hydrated && !isLoginPage && (isAdminOrManager || role === "CASHIER"));

  // Gate: non-admins are sent to login or redirected appropriately.
  useEffect(() => {
    if (status === "loading") return;
    if (isLoginPage) return;

    if (hydrated) {
      if (!role) {
        router.replace("/admin/login");
      } else if (role === "CASHIER" && !isPosPage) {
        router.replace("/admin/pos");
      } else if (!hasAccess) {
        router.replace("/admin/login");
      }
    }
  }, [isLoginPage, isPosPage, hydrated, role, hasAccess, status, router]);

  // The login screen renders standalone (no sidebar, no gate).
  if (isLoginPage) return <>{children}</>;

  // Only block rendering on initial NextAuth session fetch if we have no role yet
  const isSessionLoading = status === "loading" && !role;
  if (!hydrated || isSessionLoading || !hasAccess) {
    return (
      <div className="min-h-screen bg-slate-50 p-6">
        <AdminDashboardSkeleton />
      </div>
    );
  }

  const isActive = (href: string, exact?: boolean) =>
    exact ? pathname === href : pathname.startsWith(href);

  const Sidebar = (
    <nav className="flex h-full w-64 flex-col overflow-hidden bg-slate-900 text-slate-200">
      <div className="shrink-0 flex items-center gap-2.5 px-5 py-5 text-white border-b border-slate-800">
        <img
          src="/semart-logo.png"
          alt="Semart"
          className="h-9 w-9 rounded-xl bg-white p-1 object-contain shadow-md"
        />
        <div>
          <span className="text-base font-extrabold tracking-tight block leading-none">
            Semart
          </span>
          <span className="text-2xs font-bold text-orange-400 tracking-wider">
            ADMIN PORTAL
          </span>
        </div>
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto space-y-1 px-3 py-4">
        <div className="px-3 pb-2 text-2xs font-extrabold uppercase tracking-widest text-slate-500">
          {role === "CASHIER" ? "POS Terminal" : "Management"}
        </div>
        {getNavForRole(role).map((n) => {
          const Icon = n.icon;
          const active = isActive(n.href, (n as any).exact);
          return (
            <Link
              key={n.href}
              href={n.href}
              onClick={() => setOpen(false)}
              className={clsx(
                "flex items-center gap-3 rounded-lg px-3.5 py-2.5 text-sm font-semibold transition",
                active
                  ? "bg-gradient-to-r from-orange-500 to-amber-600 text-white shadow-md"
                  : "text-slate-300 hover:bg-slate-800/80 hover:text-white"
              )}
            >
              <Icon size={18} />
              {n.label}
            </Link>
          );
        })}
      </div>

      <div className="shrink-0 m-3 space-y-2 border-t border-slate-800 pt-3">
        <div className="px-3 py-1 flex items-center justify-between text-xs text-slate-400">
          <span className="truncate">{user?.email || session?.user?.email || "Staff User"}</span>
          <span className="text-2xs font-bold px-1.5 py-0.5 rounded bg-slate-800 text-orange-400">
            {role || "STAFF"}
          </span>
        </div>
        <button
          onClick={async () => {
            logout();
            await signOut({ redirect: false });
            router.replace("/admin/login");
          }}
          className="flex w-full items-center justify-center gap-2 rounded-lg py-2 text-xs font-bold text-red-400 hover:bg-slate-800/80 transition"
        >
          <LogOut size={15} /> Log out ({role || "Staff"})
        </button>
      </div>
    </nav>
  );

  if (isPosPage) {
    return (
      <div className="h-dvh w-full overflow-hidden bg-slate-100 font-sans antialiased">
        {children}
        <ToastHost />
      </div>
    );
  }

  return (
    <div className="flex h-dvh overflow-hidden bg-slate-50 font-sans antialiased">
      {/* Desktop sidebar */}
      <aside className="hidden md:flex h-full shrink-0 print:!hidden">{Sidebar}</aside>

      {/* Mobile drawer */}
      {open && (
        <div className="fixed inset-0 z-50 md:hidden">
          <div
            className="absolute inset-0 bg-black/50 backdrop-blur-xs"
            onClick={() => setOpen(false)}
          />
          <div className="absolute inset-y-0 left-0 h-full animate-slide-up">
            {Sidebar}
          </div>
        </div>
      )}

      <div className="flex min-w-0 flex-1 flex-col h-full overflow-hidden">
        {/* Desktop & Mobile Header Bar */}
        <header className="shrink-0 print:hidden flex items-center justify-between border-b border-slate-200 bg-white px-4 md:px-8 py-3.5 shadow-2xs">
          <div className="flex items-center gap-3">
            <button
              onClick={() => setOpen(true)}
              aria-label="Menu"
              className="md:hidden text-slate-700 hover:text-slate-900"
            >
              <Menu size={22} />
            </button>
            <div className="hidden md:flex items-center gap-2 text-xs font-semibold text-slate-500">
              <span>Siliguri Operations</span>
              <span className="text-slate-300">•</span>
              <span
                className={`font-bold flex items-center gap-1.5 ${
                  isStoreOpen ? "text-emerald-600" : "text-red-500"
                }`}
              >
                <span
                  className={`h-2 w-2 rounded-full ${
                    isStoreOpen
                      ? "bg-emerald-500 animate-ping"
                      : "bg-red-500"
                  }`}
                />{" "}
                {isStoreOpen
                  ? "Store Live & Accepting Orders"
                  : "⚠️ Store Closed — Not Accepting Orders"}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-3">
            {role === "ADMIN" && <StoreOpenToggle />}
            <span className="rounded-full bg-slate-100 px-3 py-1 text-2xs font-extrabold text-slate-600">
              Desktop Console v2.0
            </span>
          </div>
        </header>

        <main className="min-w-0 flex-1 overflow-y-auto p-4 md:p-8">
          <div className="mx-auto w-full max-w-[1600px]">{children}</div>
        </main>
      </div>
      <ToastHost />
    </div>
  );
}
