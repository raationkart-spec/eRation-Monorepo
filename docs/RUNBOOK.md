# QuickCart Runbook

Operational guide for the owner/on-call. Every external service below is optional and turns on only when its env var is set.

## 1. Environment variables

| Var | Where | Purpose |
|---|---|---|
| `DATABASE_URL` | Vercel, local | Neon **pooled** URL: host contains `-pooler`, and append `?sslmode=require&pgbouncer=true&connection_limit=1`. |
| `DIRECT_URL` | Vercel (build), local, GitHub secret | Neon **direct** (non-pooled) URL. Used by `prisma migrate` and by the backup job. `prisma generate` and the running app do not need it. |
| `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN` | Vercel | **REQUIRED in production.** Enables distributed rate limiting and the Redis check in `/api/health`. Unset means an in-memory limiter, which is per serverless instance and ineffective; production then logs a startup warning and sends a Sentry message. |
| `SENTRY_DSN` / `NEXT_PUBLIC_SENTRY_DSN` | Vercel | Server/edge and browser error reporting. |
| `SENTRY_AUTH_TOKEN`, `SENTRY_ORG`, `SENTRY_PROJECT` | Vercel build only | Source-map upload. Without the token nothing is uploaded. |
| `SENTRY_TRACES_SAMPLE_RATE` | optional | Default `0.05`. |
| `LOG_LEVEL` | optional | pino level, default `info`. |
| `MIN_APP_VERSION`, `LATEST_APP_VERSION` | optional | Mobile force-update gate, returned by `/api/config` (see GO_LIVE.md section 2). |

The full go-live env/secrets table (Vercel, GitHub, terminals) is in [GO_LIVE.md](./GO_LIVE.md#2-environment-variables-and-secrets).
| `SENTRY_DSN` (desktop) | POS terminal environment | Enables `@sentry/electron` crash reports. |
| `EXPO_PUBLIC_SENTRY_DSN` | GitHub Actions (`build-apk.yml`, `mobile-ota.yml`) | Enables `@sentry/react-native` crash reports with PII scrubbing in the mobile app. Source map upload in Gradle is disabled automatically when `SENTRY_AUTH_TOKEN` is unset. |
| `EXPO_ACCESS_TOKEN` | Vercel (optional) | Expo Push API bearer token for enhanced push security. Push notifications still work via Expo Push API without it. |
| `MIN_APP_VERSION` | Vercel (optional) | Semver floor (e.g. `1.1.0`) returned by `GET /api/config` as `minAppVersion` to trigger the mobile force-update gate. |

GitHub Actions secrets for backups: `DIRECT_URL`, `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BACKUP_BUCKET`.

### Mobile Push Notifications (Expo + FCM v1)
- Mobile push uses `expo-notifications` + `https://exp.host/--/api/v2/push/send`.
- Upload your Firebase Cloud Messaging (FCM v1) service account credentials to the Expo project (`eas credentials` / Expo dashboard) so Expo's push service can deliver to Android devices.
- `google-services.json` is injected in CI from the `GOOGLE_SERVICES_JSON_B64` GitHub secret.

### Neon pooling notes
- The app talks to Neon through PgBouncer, so serverless functions don't exhaust connections: `connection_limit=1` per instance.
- Migrations need a direct connection (advisory locks): run them with `DIRECT_URL` set, e.g. `npx prisma migrate deploy`.

## 2. Backups

- **Neon PITR:** keep point-in-time restore at 7 days minimum (Neon console, Project settings, Storage).
- **Nightly dump:** `.github/workflows/db-backup.yml`, 21:30 UTC (03:00 IST), also runnable via Actions > "DB backup" > Run workflow. Dumps land in `s3://$R2_BACKUP_BUCKET/db-backups/quickcart-<UTC timestamp>.sql.gz`; objects older than 30 days are deleted by the same job. If secrets are missing the job logs a notice and skips.
- Check the job's green status weekly; a failed run emails repo watchers.

## 3. Restore procedure (R2 dump into a Neon branch)

Never restore over production directly. Restore into a branch, verify, then cut over.

1. In Neon console create a branch (e.g. `restore-YYYYMMDD`) from the main branch, or from an earlier point in time. Copy the branch's **direct** connection string as `$RESTORE_URL`.
2. Download the dump (needs the R2 credentials):
   ```bash
   export AWS_ACCESS_KEY_ID=... AWS_SECRET_ACCESS_KEY=... AWS_DEFAULT_REGION=auto
   EP=https://<R2_ACCOUNT_ID>.r2.cloudflarestorage.com
   aws s3 ls s3://<bucket>/db-backups/ --endpoint-url $EP
   aws s3 cp s3://<bucket>/db-backups/quickcart-<stamp>.sql.gz . --endpoint-url $EP
   ```
3. Start from an empty schema on the branch (a fresh Neon branch from a point before the data existed, or run `DROP SCHEMA public CASCADE; CREATE SCHEMA public;` on the **branch only**).
4. Load it:
   ```bash
   gunzip -c quickcart-<stamp>.sql.gz | psql "$RESTORE_URL" -v ON_ERROR_STOP=1
   ```
5. Verify: row counts for `"Order"`, `"Product"`, `"User"`; latest order timestamp; `npx prisma migrate status` with `DIRECT_URL=$RESTORE_URL`.
6. Cut over: set Vercel `DATABASE_URL` (pooled host of the branch) and `DIRECT_URL` to the branch and redeploy, or in Neon promote the branch / reset the main branch to it. Then check `/api/health`.
7. Record the incident and delete stale branches.

Do a restore drill once before go-live and after major schema changes.

## 4. Health and uptime monitoring

`GET /api/health` returns `200` when the database (and Redis, if configured) answer, otherwise `503`. Body:

```json
{ "ok": true, "buildId": "<git sha>", "timestamp": "...",
  "components": { "database": { "status": "ok", "latencyMs": 12 }, "redis": { "status": "disabled" } } }
```

No secrets or error text are returned.

Suggested setup (BetterStack or UptimeRobot):
- HTTPS monitor on `https://<domain>/api/health`, every 1 to 3 minutes, expect status 200 (optionally keyword `"ok":true`), alert after 2 consecutive failures.
- Alert channel: the owner's WhatsApp/Telegram (BetterStack and UptimeRobot both support Telegram/webhook integrations), plus email.
- Second monitor on the storefront home page to catch edge/CDN failures.

## 5. Incident steps

1. **Confirm**: open `/api/health`. Check Vercel deployment status and Sentry for a new error spike.
2. **Triage by component**
   - `database: down`: check Neon status/console (compute suspended, connection limit, quota). Confirm `DATABASE_URL` still uses the `-pooler` host.
   - `redis: down`: rate limiting fails open to the per-instance limiter, so the site keeps working. Check the Upstash console.
   - Health OK but errors: look in Sentry and Vercel logs (JSON lines with `requestId`; search by id).
3. **Bad deploy**: Vercel > Deployments > promote the last good deployment (instant rollback). For a bad migration, restore per section 3.
4. **Data loss/corruption**: stop writes if needed, use Neon PITR to a branch (preferred) or the latest R2 dump, then cut over.
5. **Secrets suspected leaked**: rotate in the provider, update Vercel/GitHub, redeploy.
6. **Afterwards**: write a short post-mortem (what, impact, cause, fix, follow-up).

POS terminals keep working offline (desktop queue); verify they sync after recovery.

## 6. Known gaps

- None currently blocking store release; mobile Sentry (`@sentry/react-native`) and push notifications (`expo-notifications`) are wired in `Mobile-app` (v1.1.0+, `versionCode` 9+).
