# QuickCart

A working, **demo-ready** grocery commerce app built from the PRD. It runs with
**zero environment variables and no database** — all data lives in a seeded
in-browser mock store (localStorage), so you can show it to stakeholders
immediately.

## Run it

```bash
npm install
npm run dev
```

Open **http://localhost:3000**

## What works (demo flows)

### Storefront (`/`)
- **Home** — auto-playing banners, category chips, featured product sections
- **Categories** (`/categories`) and **Category** pages with sort + in-stock filter
- **Product detail** — gallery, price/MRP/discount, stock, add-to-cart, related items
- **Search** (`/search?q=milk`) — searches names, tags, brands
- **Cart** — quantity steppers, live bill, free-delivery threshold nudge
- **Login** — phone OTP (**any 6-digit code works**) or one-tap Google (demo)
- **Checkout** — address select, COD, serviceability check, place order
- **Orders** — history list + detail with a live status timeline; self-cancel
- **Account** — profile, editable name, address book (add / delete / set default)

### Admin (`/admin`)
- **Dashboard** — today's orders/revenue, pending, low-stock alerts, recent orders
- **Products** — list/search, create, edit, hide, live stock adjustment
- **Categories** — create / edit / show-hide
- **Orders** — filter by status, advance status through the order state machine,
  cancel (auto-marks COD collected on delivery)
- **Banners** — create/edit homepage banners with colour + icon
- **Settings** — store info, delivery fee, free-delivery threshold, serviceable
  pincodes, and a **"Reset demo data"** button

### Try this end-to-end demo
1. Add a few products to the cart from the home page.
2. Go to **Cart → Checkout** (log in with any phone + any 6-digit OTP).
3. Place the order (COD). You'll land on the order timeline.
4. Open **/admin → Orders**, advance the order to *Delivered*.
5. Back on the storefront order page, the timeline and payment status update.

> Serviceable pincodes include **560001** (the seeded demo address uses it).

## How the "dummy" mode works

- No Neon/Prisma/Better-Auth/Cloudflare/R2 — those need real credentials.
- Catalog, cart, auth, addresses, orders, and admin edits are Zustand stores
  persisted to `localStorage`. Admin edits reflect on the storefront live.
- Product images are emoji placeholders (no R2/CDN needed).
- Design tokens, screen map, order state machine, money-in-paise, and COD flow
  all follow the PRD.

## Going to production later
The real architecture from the PRD (Turborepo, Neon Postgres + Prisma, Better
Auth with Google + MSG91 OTP, Cloudflare Workers + R2, Resend email) can be
layered in by swapping the Zustand stores for API route handlers backed by the
Prisma schema. The UI, types, and flows are already aligned to that spec.

---

## Documentation Hub (`docs/`)

The repository includes a living, comprehensive documentation set maintained under [`docs/`](file:///home/amann/Freelance/anishDa/quickcart/docs):

| Document | Description |
| :--- | :--- |
| [`docs/PROJECT_OVERVIEW.md`](file:///home/amann/Freelance/anishDa/quickcart/docs/PROJECT_OVERVIEW.md) | Product vision, target users, surface scope, and production vs. demo status. |
| [`docs/ARCHITECTURE.md`](file:///home/amann/Freelance/anishDa/quickcart/docs/ARCHITECTURE.md) | Web/mobile/API/auth architecture, route map, data flows, and deployment surfaces. |
| [`docs/DATA_MODEL.md`](file:///home/amann/Freelance/anishDa/quickcart/docs/DATA_MODEL.md) | Prisma schema, domain entities, integer paise money units, and signed stock semantics. |
| [`docs/ADMIN_GUIDE.md`](file:///home/amann/Freelance/anishDa/quickcart/docs/ADMIN_GUIDE.md) | Operations manual for `/admin` portal, order fulfillment, and planned import/barcode flows. |
| [`docs/MOBILE_WEB_PARITY.md`](file:///home/amann/Freelance/anishDa/quickcart/docs/MOBILE_WEB_PARITY.md) | Feature parity matrix and architectural divergence between Next.js Web and Expo Mobile. |
| [`docs/SECURITY.md`](file:///home/amann/Freelance/anishDa/quickcart/docs/SECURITY.md) | Auth boundaries, secret handling, upload rules, authorization audit, and checklist. |
| [`docs/TESTING.md`](file:///home/amann/Freelance/anishDa/quickcart/docs/TESTING.md) | Verification commands, baseline testing posture, and unit/integration/E2E roadmap. |
| [`docs/CHANGELOG.md`](file:///home/amann/Freelance/anishDa/quickcart/docs/CHANGELOG.md) | Log of working-tree changes, release milestones, and standard PR changelog template. |
| [`docs/CONTRIBUTING.md`](file:///home/amann/Freelance/anishDa/quickcart/docs/CONTRIBUTING.md) | Dirty-worktree safety rules, documentation maintenance policy, and PR checklist. |
| [`docs/EXCEL_IMPORT_SPEC.md`](file:///home/amann/Freelance/anishDa/quickcart/docs/EXCEL_IMPORT_SPEC.md) | POS/ERP `Export Items` sheet specification, leading-zero preservation, and barcode rules. |
