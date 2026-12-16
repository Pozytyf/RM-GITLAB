# Security Summary

Comprehensive security audit and application health assessment of the **RM-LAST (Resto’MAX)** codebase (`src/server/**`, `src/customer/**`, `src/restaurant/**`, `src/superadmin/**`, `src/services/**`, `server.ts`, `package.json`).

### Reviewed Files

- **Server Infrastructure & Entrypoints:** `server.ts`, `src/server/app.ts`, `src/server/auth.ts`, `src/server/rbac.ts`, `src/server/secrets.ts`, `src/server/rateLimit.ts`, `src/server/ws.ts`, `src/server/db.ts`, `src/server/knex.ts`, `src/server/db/knexfile.ts`
- **Routes, Controllers & Schemas:** `src/server/routes/{auth,public,restaurant,superadmin}.ts`, `src/server/controllers/{auth,public,operations}Controller.ts`, `src/server/validation/{publicSchemas,restaurantSchemas}.ts`
- **Services & Repositories:** `src/server/services/{authService,mailer,paymentGatewayService,printerRelay,observabilityService,diagnosticsService,integrityTestService,cronService,auditChainService,emailQueueService,redisBrokerService,pricingEngine,whatsappService,googleMapsRouting,superadminService}.ts`, `src/server/services/restaurant/**`, `src/server/services/operations/**`, `src/server/services/public/**`, `src/server/repositories/**`
- **Frontend & Tests:** `src/services/api.ts`, `src/hooks/useWebSocket.ts`, `src/utils/thermalPrint.ts`, `src/customer/{StorefrontPage,QrOrderTrackingPage,StorefrontTrackingPage}.tsx`, `src/restaurant/subscription/SubscriptionPage.tsx`, `src/superadmin/csvExport.ts`, `src/tests/**`, `src/server/tests/**`

### Issues Resolved

| Severity | Issue Description | Fix Summary | Status |
| :--- | :--- | :--- | :--- |
| **High** | `initPostgresClusterPubSub` (`src/server/ws.ts`) hardcoded `ssl: { rejectUnauthorized: false }` when `DATABASE_SSL=true`, bypassing server TLS certificate validation and ignoring `PG_SSL_CA` / `DATABASE_SSL_REJECT_UNAUTHORIZED`. | Replaced hardcoded SSL object with shared `resolvePostgresSslConfig(useSsl)` from `src/server/db/knexfile.ts` (`rejectUnauthorized: true` by default + optional CA support). | **Resolved** |
| **High** | Custom SMTP hosts in `src/server/services/mailer.ts` only checked host string literals synchronously (`isDisallowedInternalHost`), leaving email dispatch exposed to DNS-rebinding SSRF targeting loopback, private RFC1918, or cloud metadata IPs. | Added async `resolveValidatedSmtpTransport` performing DNS resolution validation and IP pinning (plus TLS `servername` preservation and private/reserved IPv4/IPv6 checks), and restricted transactional `actionUrl` to `https?://`. | **Resolved** |
| **Medium** | `authService.login` and `authService.forgotPassword` (`src/server/services/authService.ts`) ignored `_clientIp` in rate-limit keys (`login:<identifier>`, `forgot:<email>`), allowing any remote client to lock out arbitrary victim accounts across IPs. | Incorporated normalized `clientIp` into both rate-limit keys (`login:<identifier>:<ip>`, `forgot:<email>:<ip>`) while retaining per-IP brute-force thresholds. | **Resolved** |
| **Medium** | `src/customer/StorefrontPage.tsx` invoked `window.location.assign(res.checkoutUrl)` without validating the URL protocol (`https://`), inconsistent with sibling tracking and subscription pages. | Enforced `res.checkoutUrl && res.checkoutUrl.startsWith('https://')` before triggering browser navigation. | **Resolved** |
| **Low** | `src/server/services/restaurant/accountingArchiveService.ts` generated an ephemeral in-memory dev HMAC secret on every process boot, invalidating previously sealed local archives after dev restarts. | Persisted the local non-test dev secret to `data/.dev-archive-hmac-secret` (`0o600`), matching `auditChainService.ts`. | **Resolved** |
| **Operational** | `paymentGatewayService.ts` unconditionally forced `TEST` mode in production, preventing valid live go-live activation via configuration. | Unlocked production `LIVE` mode only when `ALLOW_LIVE_PAYMENTS_IN_PROD="true"`, `PAYMENT_MODE="LIVE"`, and gateway + webhook secrets are configured (`TEST` remains default). | **Resolved** |
| **Operational** | `APP_ENCRYPTION_KEY` was only checked lazily when saving secrets rather than fail-fast at server/serverless boot, and missing `CRON_SECRET` had no boot warning. | Added `assertEncryptionConfig()` at boot in `server.ts` and `api/index.ts` alongside explicit `CRON_SECRET` startup warning in production. | **Resolved** |
| **Hygiene** | Legacy helpers `assertWithinRateLimit` / `recordRateLimitHit` in `src/server/rateLimit.ts` queried only SQLite/PostgreSQL and bypassed Upstash Redis. | Routed both helpers through Upstash Redis REST (`GET` / atomic Lua `INCR` + `PEXPIRE`) with seamless DB fallback. | **Resolved** |

### Safeguards Verified

- **Authentication & RBAC:** JWT sessions stored in memory + `HttpOnly` SameSite cookies (`src/server/auth.ts`, `src/services/api.ts`); strict `requireAuth` + `requirePermission` + tenant-scoped checks and PostgreSQL RLS fail-closed enforcement verified across all tenant routes. Production refuses ephemeral or weak `< 32`-char `JWT_SECRET`.
- **SQL & CSV Safety:** Knex parameterized queries throughout; report `sortBy` parameters (`analyticsReportsRepository.ts`) constrained via strict column allowlists; CSV exports apply formula injection neutralization via `escapeCsvCell` / `escapeCsvCell`.
- **Secrets & Cryptography:** Database-stored credentials (`smtp_pass`, `fne_api_key`, `payment_secret_key`, `payment_webhook_secret`) encrypted at rest with AES-256-GCM (`src/server/secrets.ts`) and never serialized back to API responses.
- **External Requests & FNE SSRF Controls:** `fneService.ts` enforces HTTPS, DNS IP pinning, strict SNI/certificate verification (`rejectUnauthorized: true`), and blocks HTTP 3xx redirects.
- **Production Safety Defaults:** `knexfile.ts` fail-closes SQLite in production (`DATABASE_CLIENT=pg` + `DATABASE_URL` required), `auth.ts` enforces >= 32-char `JWT_SECRET`, `secrets.ts` enforces 64-hex `APP_ENCRYPTION_KEY` at startup, `cronService.ts` fail-closes `/api/cron/run` without `CRON_SECRET`, and `paymentGatewayService.ts` keeps `TEST` mode unless `ALLOW_LIVE_PAYMENTS_IN_PROD="true"` + `PAYMENT_MODE="LIVE"` + secrets are all set.

---

## PoC Verification

All regression defenses were verified defensively through automated test runs (`npm run test:auth` and `npm run test:unit`):

1. **PostgreSQL WebSocket Pub/Sub TLS Enforcement (`src/tests/security-hardening-audit.test.ts` — Test 8)**
   - **Check:** Invoked `resolvePostgresSslConfig(true)` with default env and with `PG_SSL_CA` / `DATABASE_SSL_REJECT_UNAUTHORIZED=false`.
   - **Observed Result:** Confirmed `rejectUnauthorized: true` is enforced by default when `DATABASE_SSL=true`, escaped PEM newlines in `PG_SSL_CA` are normalized cleanly, and `ws.ts` delegates directly to `resolvePostgresSslConfig`.

2. **Per-IP Lockout Isolation on Login & Password Reset (`src/tests/security-hardening-audit.test.ts` — Test 9)**
   - **Check:** Simulated 15 failed `authService.login` calls and 8 `authService.forgotPassword` calls targeting `proprietaire@lesillage.ci` from `203.0.113.99`, followed by requests from both `203.0.113.99` and `198.51.100.44`.
   - **Observed Result:** Attempt 16 from attacker IP `203.0.113.99` was rejected with HTTP `429`, while requests from legitimate IP `198.51.100.44` continued normally without lockout.

3. **SMTP Override DNS-Rebinding SSRF Guard (`src/tests/security-hardening-audit.test.ts` — Test 10)**
   - **Check:** Stubbed `dns.lookup` to resolve an external-looking custom SMTP host (`smtp-rebind.attacker.example`) to metadata IP `169.254.169.254` and triggered `sendSmtpTestEmail`.
   - **Observed Result:** Dispatch aborted prior to socket creation, returning `{ dispatched: false, status: 'FAILED', errorMessage: 'Résolution DNS de l’hôte SMTP refusée pour des raisons de sécurité.' }`.

4. **Storefront Checkout Redirect Protocol Validation (`src/customer/StorefrontPage.tsx`)**
   - **Check:** Inspected client checkout flow handling `res.checkoutUrl`.
   - **Observed Result:** Non-`https://` URLs (such as `javascript:` or insecure HTTP redirects) are ignored before `window.location.assign`, falling back safely to the in-app tracking route.

5. **Dev Accounting Archive HMAC Secret Persistence (`src/server/services/restaurant/accountingArchiveService.ts`)**
   - **Check:** Inspected secret resolution path matching `auditChainService.ts`.
   - **Observed Result:** Non-test dev runs persist a 256-bit secret to `data/.dev-archive-hmac-secret` (`0o600`), preventing archive HMAC invalidation across server restarts.

6. **Production LIVE Payment Opt-In Guard (`src/tests/security-hardening-audit.test.ts` — Test 11)**
   - **Check:** Tested `resolvePaymentPlatformCredentials()` under `NODE_ENV=production` with `PAYMENT_MODE=LIVE` with and without `ALLOW_LIVE_PAYMENTS_IN_PROD=true` and required secrets.
   - **Observed Result:** Resolves to `TEST` by default and whenever webhook/API secrets are missing; unlocks `LIVE` only with explicit opt-in and valid keys.

7. **Fail-Fast Encryption Key Validation (`src/tests/security-hardening-audit.test.ts` — Test 12)**
   - **Check:** Tested `assertEncryptionConfig()` under `NODE_ENV=production` with missing, malformed, and valid 64-hex `APP_ENCRYPTION_KEY`.
   - **Observed Result:** Rejects missing or malformed keys synchronously prior to serving traffic.

8. **Upstash Redis Consistency Across Rate-Limit Helpers (`src/tests/security-hardening-audit.test.ts` — Test 13)**
   - **Check:** Mocked Upstash Redis REST responses and invoked `recordRateLimitHit` + `assertWithinRateLimit`.
   - **Observed Result:** Increments via Redis Lua script and enforces HTTP `429` threshold cleanly via Redis.
