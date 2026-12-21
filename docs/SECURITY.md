# QuickCart — Security Policy, Threat Analysis & Operational Checklist

> **Single Source of Truth**: This document details authentication boundaries, secret management protocols, upload security, authorization vulnerabilities, rate-limiting behavior, and pre-production security checklists.

---

## 1. Authentication Boundaries & Session Management

```mermaid
flowchart TD
    subgraph Web Authentication Boundary
        Browser[Web Browser] -->|HTTP-only JWT Cookie| NextAuthServer[NextAuth.js v5 Handler]
        NextAuthServer -->|auth() Session| WebProtectedRoutes[Web API & Admin Pages]
    end

    subgraph Mobile Authentication Boundary
        MobileDevice[Expo Mobile App] -->|Google ID Token| GoogleEndpoint["/api/auth/google-native"]
        MobileDevice -->|Truecaller Code + PKCE| TruecallerEndpoint["/api/auth/truecaller"]
        MobileDevice -->|Email + 6-digit OTP| OtpEndpoint["/api/auth/verify-otp"]
        GoogleEndpoint --> UserRecord[Prisma User Record]
        TruecallerEndpoint --> UserRecord
        OtpEndpoint --> UserRecord
    end

    subgraph Data Access Boundary
        WebProtectedRoutes --> NeonDB[(Neon PostgreSQL)]
        UserRecord --> NeonDB
    end
```

### Web Surface
- Managed by **NextAuth.js v5 (Auth.js)** with JWT strategy.
- Uses cryptographically signed cookies (`authjs.session-token`).
- Gated by role: `CUSTOMER` vs `ADMIN`.

### Mobile Surface
- Authenticates using native hardware credentials:
  - **Google Sign-In**: Validates ID Token directly against Google's `tokeninfo` endpoint (`https://oauth2.googleapis.com/tokeninfo`). Verifies token audience (`aud`/`azp`) against allowed client IDs and requires `email_verified: true`.
  - **Truecaller**: Performs server-side authorization code exchange using PKCE against `https://oauth-account-noneu.truecaller.com/v1/token`. Fetches user profile from `v1/userinfo` and sanitizes phone numbers into E.164 format.
  - **Email OTP**: 6-digit cryptographic random integer with 10-minute expiration stored in `EmailOtp` table.

---

## 2. Environment Variables & Secret Management

### Strict Variable Classification

| Variable Name | Exposure | Required Environment | Description / Security Note |
| :--- | :--- | :--- | :--- |
| `DATABASE_URL` | **Server Only** | Dev, Staging, Prod | Neon PostgreSQL pooled connection string with SSL (`sslmode=require`). **Never commit.** |
| `NEXTAUTH_SECRET` / `AUTH_SECRET` | **Server Only** | Dev, Staging, Prod | 256-bit random entropy used to encrypt/sign session JWTs. Must be set in production. |
| `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` | **Server Only** | Dev, Staging, Prod | Google OAuth 2.0 Web Client credentials. |
| `APP_EMAIL` / `APP_PASSWORD` | **Server Only** | Dev, Staging, Prod | Gmail SMTP credentials for sending transactional OTP emails. |
| `ADMIN_EMAIL` / `ADMIN_PASSWORD` | **Server Only** | Dev, Staging, Prod | Master credentials for admin portal authorization. Must use strong non-default values in production. |
| `CLOUDFLARE_R2_ACCOUNT_ID` | **Server Only** | Dev, Staging, Prod | Cloudflare account identifier for R2 storage. |
| `CLOUDFLARE_R2_ACCESS_KEY_ID` | **Server Only** | Dev, Staging, Prod | S3-compatible API token access key. |
| `CLOUDFLARE_R2_SECRET_ACCESS_KEY` | **Server Only** | Dev, Staging, Prod | S3-compatible API token secret key. **Never commit.** |
| `CLOUDFLARE_R2_BUCKET_NAME` | **Server Only** | Dev, Staging, Prod | Bucket name (`groceryitems`). |
| `CLOUDFLARE_R2_PUBLIC_URL` | Public / Server | Dev, Staging, Prod | Public CDN endpoint (`https://pub-xxxxxx.r2.dev`). |
| `EXPO_PUBLIC_API_URL` | **Public (Mobile)** | Mobile Build | Base URL for backend API (`https://quickcart-nu-nine.vercel.app`). |
| `NEXT_PUBLIC_FIREBASE_*` | **Public (Web)** | Dev, Staging, Prod | Public Firebase web configuration (read-only client SDK). |

### Rules for Handling Secrets
1. **Never commit real values**: Use `.env.example` with descriptive placeholders (e.g. `your-database-url`).
2. **CI/CD Hygiene**: Mobile build secrets (e.g. `GOOGLE_SERVICES_JSON_B64`, `RELEASE_KEYSTORE_PASSWORD`) are injected via encrypted GitHub Repository Secrets.
3. **No Private Keys in VCS**: Keystores (`release.keystore`) and Google services files are base64-encoded in GitHub Secrets and restored in-memory during build steps.

---

## 3. Upload Validation & Asset Security (`/api/admin/upload`)

The file upload endpoint is protected by `assertAuthorizedRoles(["ADMIN","MANAGER"])` and enforces:
- **Extension allowlist**: `.jpg`, `.jpeg`, `.png`, `.webp`, `.avif`.
- **Magic-byte validation** (`lib/imageSniff.ts`): the file header must really be JPEG, PNG, WebP or AVIF. The client-supplied `Content-Type` and name are not trusted; the stored extension and `Content-Type` come from the detected type.
- **No SVG, no GIF**: SVG can carry `<script>`/event handlers (stored XSS, and the local-disk fallback serves uploads from the app origin), so it is rejected outright instead of sanitised.
- **File Size Cap**: Maximum 5 MB (`5 * 1024 * 1024` bytes).
- **Key Path Sanitization**: Strips path traversal characters (`..`, `/`), forces lowercase alphanumeric characters and hyphens, appends `Date.now()` timestamp.

### Known upload risks
- **Vercel Ephemeral Fallback**: When Cloudflare R2 credentials are not set, uploads fall back to `/public/uploads/`. On Vercel serverless environments, local filesystem writes are ephemeral and discarded upon container termination.

---

## 4. Authorization Vulnerabilities & Threat Analysis

### ✅ Resolved Finding 1: Guest Order Cancellation Bypass (PATCHED)
In `app/api/orders/[id]/cancel/route.ts`:
Previously: `!order.userId` evaluated to `true`, allowing anyone who knew a guest order ID to cancel it.
**Patch Applied**:
```typescript
let isOwner = false;
if ((session?.user as any)?.role === "ADMIN") {
  isOwner = true;
} else if (session?.user?.id && order.userId && order.userId === session.user.id) {
  isOwner = true;
} else {
  // Guest or tokenless verification: strictly require matching phone or user email
  const cleanPhone = phoneParam ? phoneParam.replace(/\D/g, "").slice(-10) : "";
  const orderPhone = order.customerPhone ? order.customerPhone.replace(/\D/g, "").slice(-10) : "";
  const matchesPhone = Boolean(cleanPhone && orderPhone && cleanPhone === orderPhone);
  const matchesEmail = Boolean(
    emailParam &&
    order.user?.email &&
    order.user.email.toLowerCase() === emailParam
  );
  if (matchesPhone || matchesEmail) {
    isOwner = true;
  }
}

if (!isOwner) {
  return NextResponse.json({ error: "Unauthorized" }, { status: 403 });
}
```

### 🟡 Warning Finding 2: Unauthenticated Order Queries by Email/Phone
In `GET /api/orders`:
```typescript
} else if (emailParam || phoneParam) {
  const orConditions: any[] = [];
  if (emailParam) { ... }
  if (phoneParam) { ... }
  whereClause = { OR: orConditions };
}
```
**Vulnerability**: Anyone who knows a customer's phone number or email address can query `GET /api/orders?phone=9800012345` and view their complete order history, physical delivery addresses, and purchasing behavior without authentication.
**Remediation**: Mobile requests should authenticate via signed JWT bearer tokens rather than unauthenticated query strings.

### ✅ Resolved Finding 3: Dynamic Product Creation in Order Placement (PATCHED)
In `POST /api/orders`:
Previously: Missing products were dynamically inserted with arbitrary price and `stockQty: 999`.
**Patch Applied**:
- Removed dynamic creation of unlisted products. If a product does not exist in the active catalog, the transaction throws a 400 Bad Request error.
- Strict atomic inventory reservation:
```typescript
if (product.stockQty < item.quantity) {
  throw new Error(
    `Insufficient stock for "${product.name}". Available: ${Math.max(0, product.stockQty)}, requested: ${item.quantity}`
  );
}
await tx.product.update({
  where: { id: product.id },
  data: { stockQty: { decrement: item.quantity } },
});
```

### 🟡 Warning Finding 4: Persistent Test Account
In `POST /api/auth/send-otp` and `lib/auth.ts`:
```typescript
if (cleanEmail === "test@google.com") {
  // Sets fixed OTP "123456" with expiration date 2099-12-31
}
```
**Vulnerability**: `test@google.com` can be logged into by anyone at any time with OTP `123456`.
**Remediation**: Guard this bypass strictly with `process.env.NODE_ENV !== "production"` or remove before general public release.

### 🔴 High-Severity Finding 5: Production Keystore Committed to Repository (`Mobile-app/release-keystore.b64`)
- **Finding**: The base64-encoded Android release signing keystore (`Mobile-app/release-keystore.b64`) is tracked in version control and was previously checked out and read directly by GitHub Actions CI.
- **Severity**: **CRITICAL / HIGH**. Anyone with repository read access possesses the private signing key used to authenticate release APKs and Google Play AAB bundles.
- **Irreversibility Warning**:
  > [!CAUTION]
  > **Do NOT delete or rotate this key automatically!**
  > If this app has already been uploaded or published to Google Play, rotating or destroying this signing key without Google Play App Signing key upgrade permissions will permanently prevent publishing updates to existing app installs.
- **Migration Path to GitHub Secrets**:
  1. **Step 1 (Add GitHub Secret)**: The repository owner must copy the base64 content of the release keystore and add it to **GitHub Repository Settings → Secrets and variables → Actions** as `ANDROID_RELEASE_KEYSTORE_B64`.
  2. **Step 2 (Add Credentials Secrets)**: Add `ANDROID_KEYSTORE_PASSWORD` and `ANDROID_KEY_ALIAS` secrets in GitHub Secrets.
  3. **Step 3 (CI Decoupling - Completed)**: The workflow `.github/workflows/build-apk.yml` and `scripts/configure-release-signing.js` have been updated to prioritize `secrets.ANDROID_RELEASE_KEYSTORE_B64`. Future CI runs will consume the secret directly and do not require the file.
  4. **Step 4 (Untrack from Git)**: Once the secret is verified in CI, safely remove the file from git tracking without deleting local developer backups:
     ```bash
     git rm --cached Mobile-app/release-keystore.b64
     echo "release-keystore.b64" >> Mobile-app/.gitignore
     git commit -m "security: remove release keystore from git tracking"
     ```
  5. **Step 5 (History Purge / Key Upgrade)**: If the repository was ever public, consider requesting a Key Upgrade via Google Play Console Support, or purge the commit history using `git-filter-repo` if private.

---

## 5. Barcode & Inventory Endpoint Authorization Model

| Endpoint | Method | Anonymous | Role: CUSTOMER | Role: ADMIN | Rate Limit |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `/api/products/barcode/[code]` | `GET` | **401 Unauthorized** | **200 OK (Sanitized Storefront Fields Only)** | **200 OK (Rich Internal Warehouse View)** | 60 req / min |
| `/api/admin/inventory/import/preview` | `POST` | **401 Unauthorized** | **403 Forbidden** | **200 OK (Dry-run preview)** | - |
| `/api/admin/inventory/import/commit` | `POST` | **401 Unauthorized** | **403 Forbidden** | **200 OK (Interactive upsert)** | - |
| `/api/admin/inventory/import/[id]/rollback` | `POST` | **401 Unauthorized** | **403 Forbidden** | **200 OK (Snapshot revert)** | - |
| `/api/admin/orders/[id]/status` | `POST` | **401 Unauthorized** | **403 Forbidden** | **200 OK (State transition)** | - |

### Barcode Sanitization Policy (Customer vs Admin)
1. **Storefront Customer Response**:
   - Strictly limited to safe storefront fields: `id`, `name`, `slug`, `price`, `mrp`, `image`/`imageUrl`, `emoji`, `unit`, `availability` (`IN_STOCK` / `OUT_OF_STOCK`), `isAvailable`.
   - **Strictly Withheld**: `stockQty` (clamped and omitted to prevent leaking dark-store shortages or physical stock counts), `itemCode` (POS identifier), `barcode` / `barcodeSymbology`, `category` internal object, `createdAt` / `updatedAt` timestamps.
   - **Inactive Catalog Isolation**: If `isActive === false`, customers receive `404 Not Found`.
2. **Warehouse Admin Response**:
   - Receives complete database entity including `stockQty` (signed integer showing shortages e.g. -4), `category`, `itemCode`, `barcode`, `barcodeSymbology`, and audit metadata.
3. **Abuse Mitigation**:
   - `rateLimit(`barcode-lookup:${userId}`, 60, 60000)` enforces a hard cap of 60 requests per minute per authenticated user to prevent barcode enumeration, price scraping, or denial-of-service. Returns `429 Too Many Requests`.

---

## 6. Rate Limiting Behavior

In `lib/rateLimit.ts`:
- **Implementation**: Uses an in-memory JavaScript `Map<string, { count, resetAt }>`.
- **Enforced Limits**:
  - `send-otp`: 5 requests per 15 minutes per email.
  - `login-otp`: 10 attempts per 15 minutes per email.
  - `admin-login`: 5 attempts per 15 minutes per email.
  - `barcode-lookup`: 60 requests per minute per authenticated user.
  - `public-catalog`: 120 requests per minute per IP on the public catalog/search routes (`lib/publicRateLimit.ts`, via `rateLimitAsync`). Only the 429 carries `no-store`; successful responses keep their `s-maxage` cache headers.
  - Added in the P6 audit (section 8): per-IP limits on all `/api/auth/*` routes, `pos-pair` (10/min), `order-read`/`order-cancel` (60/min), `party-import` (20/min per user).
- **Serverless Limitation**: In Vercel serverless environments, each incoming request may run in a separate container/isolate. The in-memory map is not shared across lambda instances and resets on cold starts.
- **Planned Hardening**: Migrate to a shared Redis/Upstash distributed sliding-window rate limiter.

---

## 7. Pre-Production Operational Security Checklist

- [ ] **Migrate Android Release Keystore**: Populate `ANDROID_RELEASE_KEYSTORE_B64` in GitHub Secrets and untrack `Mobile-app/release-keystore.b64`.
- [ ] **Rotate Master Admin Password**: Replace default `admin123` with a cryptographically strong 32+ character passphrase in production environment variables.
- [ ] **Generate Random NextAuth Secret**: Run `openssl rand -base64 32` and set `NEXTAUTH_SECRET` in Vercel.
- [ ] **Disable Test Account Bypass**: Ensure fixed test accounts (`test@google.com` / `123456`) are disabled in production builds.
- [ ] **Patch Guest Cancellation Guard**: Require phone/email confirmation on guest order cancellations.
- [ ] **Protect Order History**: Require signed auth headers or OTP verification before returning order history on mobile.
- [ ] **Audit Cloudflare R2 Credentials**: Restrict R2 API token permissions to PutObject and GetObject on the `groceryitems` bucket only.
- [ ] **Sanitize Uploaded SVGs**: Add SVG sanitation or disallow SVG uploads in user-facing forms.
- [ ] **Migrate Rate Limiting to Redis**: Deploy Upstash Redis rate limiting on all `/api/auth/*` and `/api/products/barcode/*` routes.
- [ ] **Verify Database SSL**: Confirm `DATABASE_URL` contains `sslmode=require` to prevent cleartext database wire traffic.

---

## 7. Documentation Maintenance Rule

> [!IMPORTANT]
> **Documentation Maintenance Rule**:
> Any security audit, dependency CVE remediation, authentication handler update, or variable rule change must update this document and be logged in `docs/CHANGELOG.md` in the same pull request.

---

## 8. API route audit (P6 exit criterion, Dec 2026)

Every `app/api/**/route.ts` (133 routes) was reviewed for authentication, rate limiting, input validation and IDOR. The table below is the result **after** the fixes in 8.2. Regenerate or extend it when you add a route; `tests/unit/api-route-guards.test.ts` fails the build if an `/api/admin/**` route has no known guard (`assertAuthorizedRoles`, `posEndpoint`/`handleSale`, `authorizeStockAuditStaff`, terminal-token helpers), if a non-admin route is neither guarded nor in the explicit public list, if an admin 500 handler echoes `error.message`, if any route reads `x-user-*` headers, if a cron route does not use `hasCronSecret`, or if a public catalog route lacks `limitPublicCatalog`.

Legend. Auth: *staff* roles are always re-read from the database with `isActive` (`lib/authGuard.ts`), never taken from the token. Rate limit: key prefix of the in-memory/Upstash limiter (`-` = none). POS sale routes also use the shared `pos-checkout` limit (180/min per cashier). Validation: *zod* = schema parse, *manual checks* = hand-rolled type/range checks, *query params only* = read-only with no body.

| Route | Methods | Auth | Rate limit | Input validation | IDOR risk |
|---|---|---|---|---|---|
| `/api/admin/banners` | DELETE,GET,POST,PUT | staff: ADMIN/MANAGER | - | manual checks | n/a: single-store staff data, role-gated |
| `/api/admin/bundles` | DELETE,GET,POST,PUT | staff: ADMIN/MANAGER | - | manual checks | n/a: single-store staff data, role-gated |
| `/api/admin/categories` | DELETE,GET,POST,PUT | staff: ADMIN/MANAGER | - | manual checks | n/a: single-store staff data, role-gated |
| `/api/admin/config` | PUT | staff: ADMIN | - | zod | n/a: single-store staff data, role-gated |
| `/api/admin/coupons` | DELETE,GET,POST,PUT | staff: ADMIN/MANAGER | - | manual checks | n/a: single-store staff data, role-gated |
| `/api/admin/dashboard` | GET | staff: ADMIN/MANAGER | - | n/a | n/a: single-store staff data, role-gated |
| `/api/admin/delivery-slots` | GET,PUT | staff: ADMIN/MANAGER | - | zod | n/a: single-store staff data, role-gated |
| `/api/admin/expiry/[batchId]/damage` | POST | staff: ADMIN/MANAGER | - | zod | n/a: single-store staff data, role-gated |
| `/api/admin/expiry/[batchId]/return` | POST | staff: ADMIN/MANAGER | - | zod | n/a: single-store staff data, role-gated |
| `/api/admin/expiry` | GET | staff: ADMIN/MANAGER | - | n/a | n/a: single-store staff data, role-gated |
| `/api/admin/flash-deals` | DELETE,GET,POST,PUT | staff: ADMIN/MANAGER | - | manual checks | n/a: single-store staff data, role-gated |
| `/api/admin/inventory/adjust` | POST | staff: ADMIN/MANAGER | - | manual checks | n/a: single-store staff data, role-gated |
| `/api/admin/inventory/import/[id]/rollback` | POST | staff: ADMIN | - | manual checks | n/a: single-store staff data, role-gated |
| `/api/admin/inventory/import/commit` | POST | staff: ADMIN/MANAGER | - | manual checks | n/a: single-store staff data, role-gated |
| `/api/admin/inventory/import/preview` | POST | staff: ADMIN/MANAGER | - | manual checks | n/a: single-store staff data, role-gated |
| `/api/admin/inventory/movements` | GET | staff: ADMIN/MANAGER | - | query params only | n/a: single-store staff data, role-gated |
| `/api/admin/inventory/opening` | GET,POST | staff: ADMIN/MANAGER | - | zod | n/a: single-store staff data, role-gated |
| `/api/admin/labels/ensure-barcodes` | POST | staff: ADMIN/MANAGER | - | zod | n/a: single-store staff data, role-gated |
| `/api/admin/labels/pdf` | POST | staff: ADMIN/MANAGER | - | zod | n/a: single-store staff data, role-gated |
| `/api/admin/labels/purchase/[id]` | GET | staff: ADMIN/MANAGER | - | query params only | n/a: single-store staff data, role-gated |
| `/api/admin/orders/[id]/assign` | POST | staff: ADMIN/MANAGER | - | zod | n/a: single-store staff data, role-gated |
| `/api/admin/orders/[id]/pick/pack` | POST | staff: ADMIN/MANAGER | - | manual checks | n/a: single-store staff data, role-gated |
| `/api/admin/orders/[id]/pick` | GET | staff: ADMIN/MANAGER | - | query params only | n/a: single-store staff data, role-gated |
| `/api/admin/orders/[id]/pick/scan` | POST | staff: ADMIN/MANAGER | - | zod | n/a: single-store staff data, role-gated |
| `/api/admin/orders/[id]/pick/unavailable` | POST | staff: ADMIN/MANAGER | - | zod | n/a: single-store staff data, role-gated |
| `/api/admin/orders/[id]/status` | PATCH | staff: ADMIN/MANAGER | - | manual checks | n/a: single-store staff data, role-gated |
| `/api/admin/orders` | GET | staff: ADMIN/MANAGER | - | query params only | n/a: single-store staff data, role-gated |
| `/api/admin/orders/stream` | GET | staff: ADMIN/MANAGER/CASHIER | - | query params only | n/a: single-store staff data, role-gated |
| `/api/admin/parties/[id]/payment-in` | POST | staff: ADMIN/MANAGER | - | zod | n/a: single-store staff data, role-gated |
| `/api/admin/parties/[id]/payment-out` | POST | staff: ADMIN/MANAGER | - | zod | n/a: single-store staff data, role-gated |
| `/api/admin/parties/[id]/reminder` | GET | staff: ADMIN/MANAGER | - | query params only | n/a: single-store staff data, role-gated |
| `/api/admin/parties/[id]` | GET,PUT | staff: ADMIN/MANAGER | - | zod | n/a: single-store staff data, role-gated |
| `/api/admin/parties/[id]/statement` | GET | staff: ADMIN/MANAGER | - | query params only | n/a: single-store staff data, role-gated |
| `/api/admin/parties/import` | POST | staff: ADMIN/MANAGER | party-import | manual checks | n/a: single-store staff data, role-gated |
| `/api/admin/parties` | GET,POST | staff: ADMIN/MANAGER | - | zod | n/a: single-store staff data, role-gated |
| `/api/admin/pos/catalog` | GET | POS terminal token or staff ADMIN/MANAGER/CASHIER (`authenticatePosClient`) | - | query params only | Low: cashier limited to own open shift (lockOpenShift); manager overrides by role |
| `/api/admin/pos/cash-movements/[id]/reverse` | POST | staff: ADMIN/MANAGER/CASHIER + POS permission | - | zod | Low: cashier limited to own open shift (lockOpenShift); manager overrides by role |
| `/api/admin/pos/cash-movements` | GET,POST | staff: ADMIN/MANAGER/CASHIER + POS permission | - | zod | Low: cashier limited to own open shift (lockOpenShift); manager overrides by role |
| `/api/admin/pos/invoices/lookup` | GET | staff: ADMIN/MANAGER/CASHIER + POS permission | - | query params only | Low: cashier limited to own open shift (lockOpenShift); manager overrides by role |
| `/api/admin/pos/online-queue` | GET | staff: ADMIN/MANAGER/CASHIER | - | n/a | Low: cashier limited to own open shift (lockOpenShift); manager overrides by role |
| `/api/admin/pos/orders/[id]/receipt` | GET | staff: ADMIN/MANAGER/CASHIER | - | query params only | Low: cashier limited to own open shift (lockOpenShift); manager overrides by role |
| `/api/admin/pos/orders/recent` | GET | staff: ADMIN/MANAGER/CASHIER | - | query params only | Low: cashier limited to own open shift (lockOpenShift); manager overrides by role |
| `/api/admin/pos/orders` | POST | staff: ADMIN/MANAGER/CASHIER + POS permission | pos-checkout | zod | Low: cashier limited to own open shift (lockOpenShift); manager overrides by role |
| `/api/admin/pos/parties` | GET,POST | staff: ADMIN/MANAGER/CASHIER + POS permission | - | zod | Low: cashier limited to own open shift (lockOpenShift); manager overrides by role |
| `/api/admin/pos/pin/verify` | POST | staff: ADMIN/MANAGER/CASHIER + POS permission | - | zod | Low: cashier limited to own open shift (lockOpenShift); manager overrides by role |
| `/api/admin/pos/products/[id]/batches` | GET | staff: ADMIN/MANAGER/CASHIER + POS permission | - | query params only | Low: cashier limited to own open shift (lockOpenShift); manager overrides by role |
| `/api/admin/pos/products` | GET | staff: ADMIN/MANAGER/CASHIER | - | query params only | Low: cashier limited to own open shift (lockOpenShift); manager overrides by role |
| `/api/admin/pos/returns` | POST | staff: ADMIN/MANAGER/CASHIER + POS permission | - | zod | Low: cashier limited to own open shift (lockOpenShift); manager overrides by role |
| `/api/admin/pos/sales/[id]/void` | POST | staff: ADMIN/MANAGER/CASHIER + POS permission | - | zod | Low: cashier limited to own open shift (lockOpenShift); manager overrides by role |
| `/api/admin/pos/sales` | POST | staff: ADMIN/MANAGER/CASHIER + POS permission | pos-checkout | zod | Low: cashier limited to own open shift (lockOpenShift); manager overrides by role |
| `/api/admin/pos/stock` | GET | POS terminal token or staff (`authenticatePosClient`) | - | query params only | Low: cashier limited to own open shift (lockOpenShift); manager overrides by role |
| `/api/admin/pos/stream` | GET | POS terminal token or staff (`authenticatePosClient`) | - | n/a | Low: cashier limited to own open shift (lockOpenShift); manager overrides by role |
| `/api/admin/pos/shifts/[id]/report` | GET | staff: ADMIN/MANAGER/CASHIER + POS permission | - | query params only | Low: cashier limited to own open shift (lockOpenShift); manager overrides by role |
| `/api/admin/pos/shifts/close` | POST | staff: ADMIN/MANAGER/CASHIER + POS permission | - | zod | Low: cashier limited to own open shift (lockOpenShift); manager overrides by role |
| `/api/admin/pos/shifts/current` | GET | staff: ADMIN/MANAGER/CASHIER + POS permission | - | query params only | Low: cashier limited to own open shift (lockOpenShift); manager overrides by role |
| `/api/admin/pos/shifts/open` | POST | staff: ADMIN/MANAGER/CASHIER + POS permission | - | zod | Low: cashier limited to own open shift (lockOpenShift); manager overrides by role |
| `/api/admin/pos/shifts` | GET | staff: ADMIN/MANAGER/CASHIER + POS permission | - | query params only | Low: cashier limited to own open shift (lockOpenShift); manager overrides by role |
| `/api/admin/pos/terminals/pair` | POST | create: ADMIN; exchange: one-time pairing code | pos-pair | zod | Low: cashier limited to own open shift (lockOpenShift); manager overrides by role |
| `/api/admin/pos/terminals/[id]/invoice-block` | POST | POS terminal token bound to the terminal id (`authenticateTerminal`) | - | zod | Low: cashier limited to own open shift (lockOpenShift); manager overrides by role |
| `/api/admin/pos/terminals` | GET | staff: ADMIN/MANAGER/CASHIER + POS permission | - | n/a | Low: cashier limited to own open shift (lockOpenShift); manager overrides by role |
| `/api/admin/push/promo` | POST | staff: ADMIN/MANAGER | admin-promo-push | manual checks | n/a: single-store staff data, role-gated |
| `/api/admin/products/[id]/barcodes` | DELETE,GET,POST,PUT | staff: ADMIN/MANAGER | - | zod | n/a: single-store staff data, role-gated |
| `/api/admin/products/[id]` | GET | staff: ADMIN/MANAGER | - | query params only | n/a: single-store staff data, role-gated |
| `/api/admin/products/barcodes/generate` | POST | staff: ADMIN/MANAGER | - | manual checks | n/a: single-store staff data, role-gated |
| `/api/admin/products/bulk-edit` | PATCH | staff: ADMIN/MANAGER | - | zod | n/a: single-store staff data, role-gated |
| `/api/admin/products/bulk` | POST | staff: ADMIN/MANAGER | - | manual checks | n/a: single-store staff data, role-gated |
| `/api/admin/products/export` | GET | staff: ADMIN/MANAGER | - | n/a | n/a: single-store staff data, role-gated |
| `/api/admin/products` | DELETE,GET,POST,PUT | staff: ADMIN/MANAGER | - | manual checks | n/a: single-store staff data, role-gated |
| `/api/admin/purchase-orders/[id]/pdf` | GET | staff: ADMIN/MANAGER | - | query params only | n/a: single-store staff data, role-gated |
| `/api/admin/purchase-orders/[id]/receive` | POST | staff: ADMIN/MANAGER | - | zod | n/a: single-store staff data, role-gated |
| `/api/admin/purchase-orders/[id]` | GET,PUT | staff: ADMIN/MANAGER | - | zod | n/a: single-store staff data, role-gated |
| `/api/admin/purchase-orders/[id]/status` | POST | staff: ADMIN/MANAGER | - | zod | n/a: single-store staff data, role-gated |
| `/api/admin/purchase-orders/from-suggestions` | POST | staff: ADMIN/MANAGER | - | zod | n/a: single-store staff data, role-gated |
| `/api/admin/purchase-orders` | GET,POST | staff: ADMIN/MANAGER | - | zod | n/a: single-store staff data, role-gated |
| `/api/admin/purchase-orders/suggestions` | GET | staff: ADMIN/MANAGER | - | query params only | n/a: single-store staff data, role-gated |
| `/api/admin/purchases/[id]/cancel` | POST | staff: ADMIN/MANAGER | - | manual checks | n/a: single-store staff data, role-gated |
| `/api/admin/purchases/[id]/post` | POST | staff: ADMIN/MANAGER | - | zod | n/a: single-store staff data, role-gated |
| `/api/admin/purchases/[id]/return` | POST | staff: ADMIN/MANAGER | - | zod | n/a: single-store staff data, role-gated |
| `/api/admin/purchases/[id]` | GET,PUT | staff: ADMIN/MANAGER | - | zod | n/a: single-store staff data, role-gated |
| `/api/admin/purchases` | GET,POST | staff: ADMIN/MANAGER | - | zod | n/a: single-store staff data, role-gated |
| `/api/admin/reports/daily` | GET | staff: ADMIN/MANAGER | - | query params only | n/a: single-store staff data, role-gated |
| `/api/admin/reports/v2/[id]` | GET | staff: per-report roles (default ADMIN/MANAGER) | - | query params only | n/a: single-store staff data, role-gated |
| `/api/admin/reports/v2/ca-pack` | GET | staff: ADMIN/MANAGER | - | query params only | n/a: single-store staff data, role-gated |
| `/api/admin/riders/[id]/deposit` | POST | staff: ADMIN/MANAGER/CASHIER | - | zod | n/a: single-store staff data, role-gated |
| `/api/admin/riders` | GET | staff: ADMIN/MANAGER/CASHIER | - | n/a | n/a: single-store staff data, role-gated |
| `/api/admin/staff/[id]/pin` | POST | staff: ADMIN (PIN set) | - | zod | Low: ADMIN only |
| `/api/admin/staff/[id]` | DELETE,PATCH | staff: ADMIN | - | manual checks | Low: ADMIN only |
| `/api/admin/staff` | GET,POST | staff: ADMIN | - | manual checks | Low: ADMIN only |
| `/api/admin/stock-audits/[id]/apply` | POST | staff: ADMIN/MANAGER (session or mobile bearer) | - | manual checks | n/a: single-store staff data, role-gated |
| `/api/admin/stock-audits/[id]/cancel` | POST | staff: ADMIN/MANAGER (session or mobile bearer) | - | manual checks | n/a: single-store staff data, role-gated |
| `/api/admin/stock-audits/[id]/count` | POST | staff: ADMIN/MANAGER (session or mobile bearer) | - | zod | n/a: single-store staff data, role-gated |
| `/api/admin/stock-audits/[id]/review` | POST | staff: ADMIN/MANAGER (session or mobile bearer) | - | manual checks | n/a: single-store staff data, role-gated |
| `/api/admin/stock-audits/[id]` | GET | staff: ADMIN/MANAGER (session or mobile bearer) | - | query params only | n/a: single-store staff data, role-gated |
| `/api/admin/stock-audits` | GET,POST | staff: ADMIN/MANAGER (session or mobile bearer) | - | zod | n/a: single-store staff data, role-gated |
| `/api/admin/upload` | POST | staff: ADMIN/MANAGER | - | extension + magic bytes (png/jpg/webp/avif), 5 MB | n/a: single-store staff data, role-gated |
| `/api/auth/[...nextauth]` | GET,POST | none (public) | - | manual checks | n/a (credential exchange) |
| `/api/auth/google-native` | POST | none (public) | google-native | manual checks | n/a (credential exchange) |
| `/api/auth/otp` | POST | none (public) | send-otp | manual checks | n/a (credential exchange) |
| `/api/auth/send-otp` | POST | none (public) | send-otp | manual checks | n/a (credential exchange) |
| `/api/auth/truecaller` | POST | none (public) | truecaller | manual checks | n/a (credential exchange) |
| `/api/auth/verify-otp` | POST | none (public) | verify-otp | manual checks | n/a (credential exchange) |
| `/api/auth/verify` | POST | none (public) | verify-otp | manual checks | n/a (credential exchange) |
| `/api/banners` | GET | none (public) | public-catalog | n/a | n/a: public catalog data |
| `/api/bundles` | GET | none (public) | public-catalog | n/a | n/a: public catalog data |
| `/api/categories` | GET | none (public) | public-catalog | n/a | n/a: public catalog data |
| `/api/config` | GET | none (public) | public-catalog | n/a | n/a: public catalog data |
| `/api/coupons` | GET | none (public) | public-catalog | n/a | n/a: only `isPublic` coupons, no counters or limits |
| `/api/coupons/validate` | POST | none (public) | coupon-validate | manual checks | n/a: public catalog data |
| `/api/cron/cleanup-idempotency` | GET,POST | cron secret (Bearer, timing-safe) or ADMIN session on POST | - | manual checks | n/a |
| `/api/cron/integrity` | GET | cron secret (Bearer, timing-safe) | - | n/a | n/a |
| `/api/cron/expiry-alert` | GET,POST | cron secret (Bearer, timing-safe) or ADMIN session on POST | - | manual checks | n/a |
| `/api/cron/owner-digest` | GET,POST | cron secret (Bearer, timing-safe) or ADMIN session on POST | - | manual checks | n/a |
| `/api/delivery-slots` | GET | none (public) | public-catalog | n/a | n/a: next 3 days of slot availability, no PII |
| `/api/flash-deals` | GET | none (public) | public-catalog | n/a | n/a: public catalog data |
| `/api/health` | GET | none (public) | - | n/a | n/a: public catalog data |
| `/api/orders/[id]/cancel` | POST | customer (session/mobile bearer) or guest order token | order-cancel | manual checks | Guarded: owner, staff or guest access token (timing-safe); same 404 for missing/foreign |
| `/api/orders/[id]` | GET | customer (session/mobile bearer) or guest order token | order-read | query params only | Guarded: owner, staff or guest access token (timing-safe); same 404 for missing/foreign |
| `/api/orders` | GET,POST | customer (session/mobile bearer) or guest order token | order-create | zod | Guarded: customers see only own orders; staff see all |
| `/api/products/[slug]` | GET | none (public) | public-catalog | query params only | n/a: public catalog data |
| `/api/products/barcode/[code]` | GET | customer or staff (session/mobile bearer) | barcode-lookup | query params only | n/a: public catalog data |
| `/api/products` | GET | none (public) | public-catalog | query params only | n/a: public catalog data |
| `/api/products/trending` | GET | none (public) | public-catalog | n/a | n/a: public catalog data |
| `/api/rider/orders/[id]/deliver` | POST | RIDER (DB role) | - | zod | Guarded: assignment must belong to the calling rider |
| `/api/rider/orders` | GET | RIDER (DB role) | - | n/a | Guarded: assignment must belong to the calling rider |
| `/api/user/addresses` | DELETE,GET,POST,PUT | customer (session/mobile bearer, DB `isActive`) | - | zod | Guarded: scoped to session/bearer user id |
| `/api/user/delete` | POST | customer (own account) | user-delete | manual checks | Guarded: scoped to session/bearer user id |
| `/api/user/device-token` | DELETE,POST | customer (session/mobile bearer) | - | manual checks | Guarded: scoped to session/bearer user id |
| `/api/user/lists` | GET,POST | customer (session/mobile bearer) | - | zod | Guarded: scoped to session/bearer user id |
| `/api/user/lists/[id]` | DELETE,GET,PATCH | customer (session/mobile bearer) | - | zod | Guarded: scoped to session/bearer user id; list owner checked |
| `/api/user/lists/[id]/items` | DELETE,PATCH,POST | customer (session/mobile bearer) | - | zod | Guarded: scoped to session/bearer user id; list owner checked |
| `/api/user/lists/[id]/to-cart` | POST | customer (session/mobile bearer) | - | n/a | Guarded: scoped to session/bearer user id; list owner checked |
| `/api/user/profile` | PATCH | customer (session/mobile bearer) | - | manual checks | Guarded: scoped to session/bearer user id |
| `/api/user/tokens` | GET | customer (session/mobile bearer) or guest order token | - | n/a | Guarded: scoped to session/bearer user id |

### 8.1 Method

`app/api` was enumerated with a script (methods, guard calls, limiter keys, schema usage), then every route without an obvious guard and every route handling money, stock, identity or file input was read by hand. Raw `error.message` responses were found with a repo-wide grep.

### 8.2 Findings fixed in this change

| # | Finding | Fix |
|---|---|---|
| F1 | `GET /api/config` is public and returned the **entire** `StoreConfig` row: petty-cash approval limit and categories, drawer denominations, discount cap, short-change write-off cap, return window, negative-stock flag, printer settings, invoice prefixes | `select` allowlist of storefront fields only; unit test asserts the POS fields are not selected |
| F2 | `POST /api/auth/google-native` and `POST /api/auth/truecaller` had **no rate limit** (outbound calls to Google/Truecaller, account creation, token minting) | 30 requests / 15 min per IP |
| F3 | OTP routes (`send-otp`, `otp`, `verify-otp`, `verify`) were limited **per email only**, so one client could email-bomb unlimited different addresses or brute-force many accounts in parallel | added per-IP limits (20 sends / 15 min, 60 verifications / 15 min) on top of the per-email limits |
| F4 | `POST /api/admin/pos/terminals/pair` with `action: "exchange"` is unauthenticated by design (one-time code) and had no rate limit | 10 attempts / min per IP |
| F5 | `GET /api/orders/[id]` and `POST /api/orders/[id]/cancel` accept a guest access token and had no limiter (token guessing / enumeration load) | 60 requests / min per IP (tokens are 256-bit, so this is defence in depth) |
| F6 | Raw `error.message` leaked to clients from 500 handlers (Prisma/driver text, schema names) in `admin/categories`, `admin/banners`, `admin/products` (create, update, delete), `admin/products/bulk`, `admin/inventory/import/preview`, `admin/orders`, `admin/upload`, `admin/reports/v2/ca-pack` | Generic messages; details stay in server logs. Regression test greps for the pattern |
| F7 | `PUT /api/admin/config` accepted `Number(anything)`: NaN, negative or enormous delivery fees / thresholds and arbitrary pincodes | zod bounds (integer 0 to 100,000,000 paise, 6-digit pincodes, name length) |
| F8 | `POST/PUT /api/user/addresses` stored unvalidated, unbounded strings and unlimited addresses per user | zod schema (lengths, 6-digit pincode) and a 20-address cap |
| F9 | `GET /api/admin/products` always returned the whole catalog (8.7 MB, 0.8 s at 10k SKUs) | optional `q`, `limit`, `cursor` (legacy no-param call unchanged) |

### 8.2b Follow-up fixes (items O2-O8 of the first audit)

| # | Finding | Fix |
|---|---|---|
| F10 | `GET /api/products/barcode/[code]` returned raw `error.message` on 500, and still honoured `x-user-*` headers under `NODE_ENV=test` | Generic message; header shim removed |
| F11 | `GET /api/coupons` listed every active coupon with usage counters (code enumeration) | New `Coupon.isPublic` (migration `20261228000000_coupon_is_public`, default false). The endpoint returns only `isPublic` coupons that are active, unexpired and not used up, with `code`, `description`, `discountType`, `discountValue`, `minOrderValue`, `maxDiscount`, `expiresAt`. Validating a specific code is unchanged. Admin: "Show publicly" checkbox on Discounts |
| F12 | Public catalog/search routes had no limiter | 120/min per IP (`limitPublicCatalog`, `rateLimitAsync`); responses stay CDN-cacheable |
| F13 | SVG (and GIF) uploads allowed; type trusted from the client | Allow png/jpg/webp/avif only, validated by magic bytes |
| F14 | `/api/user/addresses` was session-only, so mobile addresses lived only on the device | Uses `resolveRequester` (bearer or session, DB `isActive`). Mobile store syncs to it (local-first, merge on login). Fixed a PUT that reset `isDefault` on partial updates |
| F15 | `admin/inventory/import/*` trusted `x-user-role` when `NODE_ENV=test` and read the NextAuth role without a DB check | `assertAuthorizedRoles` (ADMIN/MANAGER; rollback ADMIN only) |
| F16 | `CRON_SECRET` compared with `===` | `lib/cronAuth.ts` `hasCronSecret` (SHA-256 both sides + `timingSafeEqual`), used by all four cron routes |

Also new: `POST /api/admin/parties/import` ships with ADMIN/MANAGER auth, a 20/min limiter, a 5 MB file cap, a 5,000-row cap and per-row validation.

### 8.3 Status of the first audit's open issues

| # | Where | Status |
|---|---|---|
| O1 | `GET /api/products` unbounded | **Fixed** (cursor pagination, legacy no-param call capped at 500, `s-maxage` + SWR headers, server cache) |
| O2 | barcode route leaks `error.message` | **Fixed** (F10) |
| O3 | `GET /api/coupons` enumerable | **Fixed** (F11) |
| O4 | public catalog uncached/unlimited | **Fixed**: cache headers (O1) + per-IP limiter (F12) |
| O5 | import routes' `NODE_ENV=test` header shim | **Fixed** (F15) |
| O6 | SVG uploads | **Fixed** (F13). Still recommended: require R2 in production (local-disk fallback is ephemeral on Vercel) |
| O7 | `/api/user/addresses` session-only | **Fixed** (F14) |
| O8 | `CRON_SECRET` not timing-safe | **Fixed** (F16) |
| O9 | `lib/rateLimit.ts` per-instance without Upstash | **Open**: make Upstash mandatory in production (GO_LIVE.md section 2) |
| O10 | Mobile `lib/api.ts` ignored `minAppVersion` | Handled by `ForceUpdateGate` |

### 8.4 Dependency audit (`npm audit --omit=dev`)

Before: 21 vulnerabilities (3 critical, 17 high, 1 moderate). `npm audit fix` (semver-compatible only) cleared **all 3 critical** (`next`, `vite`, `websocket-driver`) plus `sharp`, `re2js` and `source-map-js` by updating the lockfile (next 15.5.31). Remaining **high** issues have no non-breaking fix and were left deliberately:

| Package | Why left | Mitigation |
|---|---|---|
| `xlsx` (SheetJS 0.18.5: prototype pollution, ReDoS) | No fixed version on npm; project needs it for imports/exports | Only ADMIN/MANAGER can upload; 5-10 MB caps; parse in a server function only. Plan: move to the SheetJS CDN build or `exceljs` |
| `nodemailer`, `@auth/core`, `next-auth`, `@auth/prisma-adapter` | Fix would be a semver-major / downgrade of next-auth v5 beta | Mail recipients are fixed OTP/digest addresses; upgrade with the next auth release |
| `firebase` (`@grpc/grpc-js` via Firestore) | Requires firebase 13 (major) | Firestore is not used server-side; client SDK only |
| `prisma` / `@prisma/config` (`effect`, `deepmerge-ts`) | Requires prisma 7 (major) | Dev/CLI-time code, not in the request path |
| `postcss` (via Next's bundled copy) | Fixed only with a newer Next minor | Build-time only |

Re-run `npm audit --omit=dev` monthly (GO_LIVE.md section 7).
