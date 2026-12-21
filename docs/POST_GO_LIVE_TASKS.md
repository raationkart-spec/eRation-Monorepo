# Post go-live tasks (hand these to an agent)

**Status, 21 Dec 2026:**
- Code is live on production (`main` @ `da15334`, Vercel `quickcart-nu-nine.vercel.app`).
- The production Neon DB is migrated, with zero drift.
- Builds v1.1.0 are ready:
  - `~/quickcart-builds/v1.1.0/quickcart-aab/app-release.aab`: Play Store upload, versionCode 9.
  - `~/quickcart-builds/v1.1.0/quickcart-apk/app-release.apk`: install directly to test.
  - `~/quickcart-builds/v1.1.0/quickcart-pos-windows/Semart POS Setup 1.1.0.exe`: counter installer. The GitHub release `v1.1.0` is still a **Draft**.

Each task below is self-contained. Do them in order. 🔒 means only a human can do it, because it needs a login, a password or physical hardware. 🤖 means an agent can do it once the human has logged in.

**Rules for any agent**
- Never commit secrets. Put them only in Vercel or GitHub secrets.
- Never run tests against the `.env` `DATABASE_URL`, which is production. For tests, use local Postgres. See `docs/TESTING.md` and the `U=...` pattern in this repo's history.

---

## T1 🔒 Rotate the Gmail app password (do today)
The old password is in git history, so treat it as leaked.
1. Google Account → Security → App passwords. Revoke the old one and create a new one.
2. Put the new value in Vercel as `APP_PASSWORD`. Keep `APP_EMAIL` as is. Also update the local `.env`.
3. Redeploy (T2 covers this), then test a login OTP email.

## T2 🤖 Set the Vercel production env vars
Before the agent starts, the human runs `vercel login`, then `vercel link` in the repo and picks the existing project `quickcart`.

For each variable, the agent runs `vercel env add <NAME> production`. Generate random values with `openssl rand -base64 32`.

| Name | Value / where from | Priority |
|---|---|---|
| `CRON_SECRET` | random | **must**: nightly digest, expiry alert and integrity check return 401 without it |
| `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN` | create a free DB at upstash.com (region close to `us-east-2`) | **must**: rate limiting |
| `DIRECT_URL` | same Neon URL as `DATABASE_URL`, non-pooler host | **must** |
| `DATABASE_URL` | switch to the Neon **pooler** URL (`-pooler` in the host) + `?sslmode=require&pgbouncer=true&connection_limit=1` | **must** under load |
| `OWNER_EMAIL` | owner's email (nightly digest + alerts) | **must** |
| `ALERT_EMAIL` | dev's email (integrity drift alerts) | should |
| `NEXT_PUBLIC_STORE_LEGAL_NAME`, `NEXT_PUBLIC_STORE_ADDRESS`, `NEXT_PUBLIC_STORE_PHONE`, `NEXT_PUBLIC_STORE_EMAIL`, `NEXT_PUBLIC_STORE_FSSAI` | from the shop owner | **must**: the legal pages show placeholders without them |
| `NEXT_PUBLIC_GRIEVANCE_NAME`, `NEXT_PUBLIC_GRIEVANCE_EMAIL`, `NEXT_PUBLIC_GRIEVANCE_PHONE` | from the shop owner | **must** (e-commerce rules) |
| `NEXT_PUBLIC_UPI_VPA` | the store's UPI id | should: UPI QR on receipts and the customer display |
| `SENTRY_DSN`, `NEXT_PUBLIC_SENTRY_DSN` | create a project at sentry.io (Next.js) | should |
| `EXPO_ACCESS_TOKEN` | expo.dev → Access tokens | optional (push) |
| `MIN_APP_VERSION` | leave unset for now | later |
| `REVIEW_ACCOUNT_*` | **leave unset** | never |

These must already exist; check them and don't change them: `NEXTAUTH_SECRET`, `NEXTAUTH_URL`, `GOOGLE_CLIENT_*`, `ADMIN_EMAIL`/`ADMIN_PASSWORD`, `CLOUDFLARE_R2_*`, `NEXT_PUBLIC_FIREBASE_*`.

**Done when:** after `vercel --prod` (or any push to main), `curl https://quickcart-nu-nine.vercel.app/api/health` shows `"redis":{"status":"ok"}`, and `curl -H "Authorization: Bearer $CRON_SECRET" https://quickcart-nu-nine.vercel.app/api/cron/integrity` returns 200.

## T3 🤖 Set the GitHub Actions secrets for nightly DB backups
`gh` is already logged in. Run `gh secret set <NAME>` for:
- `DIRECT_URL`: the Neon direct URL
- `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`: a Cloudflare R2 API token with access to that bucket
- `R2_BACKUP_BUCKET`: a new **private** bucket, e.g. `semart-db-backups`

**Done when:** `gh workflow run db-backup.yml` succeeds and a `.dump.gz` appears in the bucket. Once, restore it into a Neon branch following `docs/RUNBOOK.md` (the restore drill).

Optionally, enable the secret scan by setting `GITLEAKS_LICENSE`.

## T4 🔒 Play Store
1. Play Console → create the app (package name from `Mobile-app/app.json`) → **enroll in Play App Signing**. The old keystore is in git history, so let Google hold the app signing key.
2. Upload `app-release.aab` to Internal testing first, then Production.
3. Store listing links:
   - privacy policy `https://quickcart-nu-nine.vercel.app/legal/privacy`
   - data deletion `https://quickcart-nu-nine.vercel.app/legal/delete-account`
4. Data safety form: name, email, phone, address, order history and approximate location are collected. Crash data is collected if Sentry is on. Nothing is shared or sold.
5. Push notifications: upload the FCM v1 service account to Expo (expo.dev → project → Credentials → Android → FCM V1), or push won't deliver. See `docs/RUNBOOK.md`.

## T5 🔒 First counter PC: hardware check, then publish the desktop release
1. On one Windows counter, install `Semart POS Setup 1.1.0.exe`.
2. Admin → POS → Terminals: create a pairing code and enter it in the app.
3. Set the receipt printer (RETSOL RTP-81), the label printer and the customer display (second monitor).
4. Run the checklist in `docs/GO_LIVE.md` → "Terminal setup / hardware test":
   - receipt prints and auto-cuts
   - the drawer opens **only** on cash
   - the UPI QR on the receipt scans
   - labels print
   - unplug the internet → make 3 bills → plug it back → they sync, and Admin → Reports → negative-stock / day book shows them
5. If everything passes, publish the draft release: `gh release edit v1.1.0 --draft=false -R raationkart-spec/eRation-Monorepo` (🤖). Other counters auto-update from 1.0.2.

## T6 🤖 Data migration from the old software (Vyapar or another)
In Admin:
1. Products → Import: the Vyapar "Items" export xlsx (aliases are supported). Preview, then commit.
2. Parties → Import Excel: the Vyapar "Party" export with opening balances.
3. Opening stock: the Inventory → Opening stock screen, or run a full Stock audit.
4. Staff: create cashiers, set their PINs, set permissions (Staff → Permissions).
5. Print `docs/POS_CHEATSHEET.md` for the counter.

**Done when:** `DATABASE_URL=<prod direct url> npx tsx scripts/reconcile.ts` prints "No ledger drift found".

## T7 🔒 3-day parallel run → cutover
Run the old system and Semart POS side by side for 3 days. Compare the Z report against the old day-end totals every night. Then switch fully (`docs/GO_LIVE.md` §6).

## T8 🤖 Small follow-ups (code)
- `docs/GO_LIVE.md` says the desktop `POS_URL` default is `localhost:3000`. That is only in dev mode. Packaged builds default to `https://quickcart-nu-nine.vercel.app/admin/pos`. Fix the doc, and set `POS_URL` if the domain changes.
- The permissions `inventory.adjust` and `reports.profit` exist in the Staff → Permissions UI, but nothing checks them yet. Add the checks in the inventory adjust route and in the profit columns/reports.
- Nice-to-have: a Tally export, and Razorpay if prepaid demand appears. Both were deliberately left out of scope.

## T9 🔒 After one month
Ask the CA whether Reports → "CA export pack" (monthly xlsx) has everything they need for GST filing. Adjust columns if not.
