# Security Summary

**Reviewed Files**: 48
**Issues Resolved**: 10

Full-stack security audit and vendor-independence cleanup of the **Resto’MAX** codebase (`src/server/**`, `src/customer/**`, `src/restaurant/**`, `src/superadmin/**`, `src/services/**`, `src/tests/**`, `server.ts`, `api/index.ts`, `package.json`, `.env.example`), following removal of all third-party hosting and database-vendor (`Supabase`, `Railway`, `runtime`) coupling.

### Reviewed Scope

- **Server Infrastructure & Entrypoints:** `server.ts`, `api/index.ts`, `src/server/app.ts`, `src/server/origin.ts`, `src/server/auth.ts`, `src/server/rbac.ts`, `src/server/secrets.ts`, `src/server/rateLimit.ts`, `src/server/ws.ts`, `src/server/db.ts`, `src/server/knex.ts`, `src/server/db/knexfile.ts`, `src/server/migrations/**`
- **Routes, Controllers & Validation Schemas:** `src/server/routes/{auth,public,restaurant,superadmin}.ts`, `src/server/controllers/{auth,public,restaurant,superadmin,operations}Controller.ts`, `src/server/validation/{publicSchemas,restaurantSchemas}.ts`
- **Services & Repositories:** `src/server/services/{authService,mailer,paymentGatewayService,printerRelay,observabilityService,diagnosticsService,integrityTestService,cronService,auditChainService,emailQueueService,redisBrokerService,pricingEngine,whatsappService,googleMapsRouting,superadminService}.ts`, `src/server/services/restaurant/**`, `src/server/services/operations/**`, `src/server/services/public/**`, `src/server/repositories/**`
- **Frontend & Tests:** `src/services/api.ts`, `src/hooks/useWebSocket.ts`, `src/utils/{safeUrl,thermalPrint}.ts`, `src/customer/{StorefrontPage,QrMenuPage,QrOrderTrackingPage,StorefrontTrackingPage}.tsx`, `src/restaurant/**`, `src/superadmin/**`, `src/tests/**`, `src/server/tests/**`

### Issues Resolved

| Area | File | Line | What Was Happening | Impact | Status | How It Was Fixed |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| Outbound Probe SSRF | `src/server/services/diagnosticsService.ts` | 76 | `probeHttpsGatewayReachability` used an unpinned `fetch(..., { method: 'HEAD' })` after initial URL validation, allowing DNS rebinding to reach loopback, private, or cloud metadata IPs. | High | Fixed | Replaced `fetch` with `resolvePinnedGatewayAddress` + `requestPinnedGateway` (`HEAD` support added in `src/server/services/paymentGatewayService.ts:390`) to pin resolved public IP, enforce SNI/TLS (`rejectUnauthorized: true`), and reject redirects. |
| Untrusted Proxy Host Header | `src/server/controllers/authController.ts` | 41 | Outside production without `APP_URL`, `resolveSafeBaseUrl` read `req.get('x-forwarded-host')` first, allowing spoofed forwarded host headers to poison password-reset, activation, and checkout return URLs. | Medium | Fixed | Removed `x-forwarded-host` from fallback resolution so only direct validated `Host` header (or `localhost:3000`) is used when `APP_URL` / `VERCEL` host is absent. |
| PostgreSQL Pub/Sub TLS Validation | `src/server/ws.ts` | — | `initPostgresClusterPubSub` hardcoded `ssl: { rejectUnauthorized: false }` when `DATABASE_SSL=true`, bypassing certificate validation and ignoring `PG_SSL_CA`. | High | Fixed | Delegated SSL configuration to shared `resolvePostgresSslConfig(useSsl)` (`rejectUnauthorized: true` by default with optional `PG_SSL_CA` support). |
| Custom SMTP DNS-Rebinding SSRF | `src/server/services/mailer.ts` | — | Custom tenant SMTP hosts only checked hostname strings synchronously before connecting. | High | Fixed | Added async `resolveValidatedSmtpTransport` performing DNS resolution validation, IP pinning, TLS `servername` preservation, and `https?://` link checks. |
| Per-IP Auth Rate-Limit Bypass | `src/server/services/authService.ts` | — | `login` and `forgotPassword` keyed rate limits only on email/identifier, enabling cross-IP victim lockout DoS. | Medium | Fixed | Scoped rate-limit keys by normalized client IP (`login:<identifier>:<ip>`, `forgot:<email>:<ip>`). |
| Unchecked Checkout Redirect URL | `src/customer/StorefrontPage.tsx` | — | Redirected directly to `res.checkoutUrl` without checking protocol safety. | Medium | Fixed | Enforced `https://` URL prefix validation prior to browser navigation. |
| Ephemeral Dev Archive Secret | `src/server/services/restaurant/accountingArchiveService.ts` | — | Generated an in-memory HMAC secret per restart in dev mode, breaking historical archive verification. | Low | Fixed | Persisted local non-test secret to `data/.dev-archive-hmac-secret` (`0o600`). |
| Production Payment & Startup Guards | `src/server/services/paymentGatewayService.ts`, `server.ts`, `api/index.ts`, `src/server/rateLimit.ts` | — | Missing startup encryption check, rigid production LIVE flag, and non-Redis legacy rate-limit helpers. | Operational | Fixed | Added startup `assertEncryptionConfig()`, explicit `ALLOW_LIVE_PAYMENTS_IN_PROD=true` gate for LIVE payments, and Upstash Redis routing in `assertWithinRateLimit` / `recordRateLimitHit`. |
| Database / Hosting Vendor Decoupling | `src/server/migrations/**`, `src/server/db/knexfile.ts`, `src/server/origin.ts`, `.env.example` | — | Legacy `Supabase`, `Railway`, and `internal_runtime_access` / `restomax_runtime` references coupled migrations, TLS detection, and docs to third-party platforms. | Operational | Fixed | Removed all `Supabase`, `Railway`, and `runtime` role/policy artifacts (including remaining `internal_runtime_access` drops in `202612060023` and `202612100035`) for a clean vendor-neutral PostgreSQL + Node/Vercel deployment base. |
| Dependency Security Scan | `package.json`, `package-lock.json` | — | Checked production and full dependency graph via `npm audit --omit=dev --json`. | Verified Clean | Fixed | Confirmed **0 vulnerabilities** across 250 production dependencies (784 total packages). |

### Safeguards Verified

| Area | File | How It's Protected |
| :--- | :--- | :--- |
| Authentication, Sessions & CSRF | `src/server/auth.ts`, `src/server/origin.ts`, `src/server/app.ts` | Cookie auth uses `HttpOnly`, `SameSite=Lax`, and constant-time `X-CSRF-Token` validation alongside strict `Origin` matching (ignoring `X-Forwarded-Host`); production requires `>= 32`-char `JWT_SECRET`. |
| Role-Based & Tenant Isolation | `src/server/rbac.ts`, `src/server/knex.ts`, `src/server/routes/*.ts` | Every restaurant endpoint checks `requireAuth`, granular permissions (e.g. `settings:write` for network probes), tenant `restaurantId`, and PostgreSQL fail-closed Row-Level Security. |
| Secrets & Encryption at Rest | `src/server/secrets.ts`, `src/server/services/emailQueueService.ts` | Gateway secrets, FNE API keys, SMTP passwords, and queued email payloads are encrypted at rest with AES-256-GCM using `APP_ENCRYPTION_KEY` (validated at boot) and omitted from API responses. |
| SQL & CSV Formula Safety | `src/server/repositories/**`, `src/server/services/restaurant/financeService.ts`, `accountingService.ts` | All queries use Knex parameterized bindings; report sorting uses strict column allowlists; CSV cells neutralize leading formula triggers (`=`, `+`, `-`, `@`, tabs, CR) via `escapeCsvCell`. |
| Outbound HTTPS & TCP Relays | `src/server/services/paymentGatewayService.ts`, `diagnosticsService.ts`, `fneService.ts`, `printerRelay.ts` | Payment, FNE, SMTP, printer port (`9100`), and diagnostic probe targets block loopback/private/RFC1918/IPv6-embedded/metadata ranges via DNS resolution pinning, TLS certificate verification, and redirect rejection. |
| Input Schemas & Public Ordering | `src/server/validation/{publicSchemas,restaurantSchemas}.ts`, `src/server/services/public/**` | Zod `.strip()` schemas strip undeclared fields; public storefront/QR tracking and payment flows require signed `trackingToken` + `sessionId` ownership checks and atomic DB row locks. |

---

## PoC Verification

### 1. Diagnostic Gateway Probe DNS-Rebinding SSRF

#### Summary
| Field | Value |
| :--- | :--- |
| Issue Type | DNS-Rebinding Outbound Request (SSRF) |
| Impact | High |
| Affected File | `src/server/services/diagnosticsService.ts:76` |
| Test Scenario | Trigger `probeHttpsGatewayReachability(new URL('https://rebind.gateway.example/health'))` where initial config validation passed, then DNS resolves to cloud metadata IP `169.254.169.254`. |

#### How It Was Fixed
`probeHttpsGatewayReachability` now delegates DNS resolution and transport to `resolvePinnedGatewayAddress` and `requestPinnedGateway` (`method: 'HEAD'`), binding the TLS socket directly to the validated public IP instead of re-resolving via `fetch()`.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
| :--- | :--- | :--- |
| 1 | `POST /api/restaurant/diagnostic/run` verifies `settings:write` permission and calls `probeHttpsGatewayReachability` (`diagnosticsService.ts:379`). | Request authorized for network probe |
| 2 | `resolvePinnedGatewayAddress('rebind.gateway.example')` (`paymentGatewayService.ts:366`) runs `dns.lookup(..., { all: true })` and inspects every returned address with `isDisallowedGatewayHost`. | Metadata IP `169.254.169.254` flagged |
| 3 | Function throws prior to calling `https.request`; `diagnosticsService.ts:95` catches and returns `{ reachable: false }` with zero outbound packets sent. | **Blocked Safely** (`src/tests/security-hardening-audit.test.ts` Test 14) |

#### Conclusion
**Fix Verified** - DNS rebinding to loopback, private, or metadata IPs during diagnostic reachability checks is rejected before any TCP/TLS socket opens.

---

### 2. Untrusted `X-Forwarded-Host` Poisoning in `resolveSafeBaseUrl`

#### Summary
| Field | Value |
| :--- | :--- |
| Issue Type | Host Header Spoofing in Generated Action Links |
| Impact | Medium |
| Affected File | `src/server/controllers/authController.ts:41` |
| Test Scenario | Send request without `APP_URL` set, carrying `Host: app.restomax.ci` alongside forged `X-Forwarded-Host: evil-phishing.example`. |

#### How It Was Fixed
Removed `req.get('x-forwarded-host')` from `resolveSafeBaseUrl`, retaining only canonical `APP_URL`, platform host env, or direct validated `Host` header fallback.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
| :--- | :--- | :--- |
| 1 | Forged header arrives at `resolveSafeBaseUrl(req)` (`authController.ts:6`). | Input inspected |
| 2 | Line 41 reads `req.get('host')` (`app.restomax.ci`) and skips `x-forwarded-host`. | Spoofed header ignored |
| 3 | Regex validates hostname syntax and returns `https://app.restomax.ci`. | **Handled Safely** (`src/tests/security-hardening-audit.test.ts` Test 15) |

#### Conclusion
**Fix Verified** - Attacker-controlled `X-Forwarded-Host` headers can no longer alter password-reset, invitation, or payment callback base URLs.

---

### 3. Additional Security Regression Checks (`src/tests/security-hardening-audit.test.ts`)

All automated security suites (`npm run test:unit`, `npm run test:auth`, `npx tsx --test src/tests/security-hardening-audit.test.ts`) were executed after patching:
- **PostgreSQL WebSocket Pub/Sub TLS Enforcement (Test 8):** Verified `resolvePostgresSslConfig(true)` enforces `rejectUnauthorized: true` by default and honors `PG_SSL_CA`.
- **Per-IP Lockout Isolation (Test 9):** Simulated 15 failed logins + 8 forgot-password calls from `203.0.113.99` (blocked with HTTP `429`) while `198.51.100.44` remained unaffected.
- **Custom SMTP Metadata SSRF Guard (Test 10):** Stubbed custom SMTP DNS to `169.254.169.254`; aborted before socket connection.
- **Production LIVE Payment Opt-In & Fail-Fast Key Validation (Tests 11–12):** Verified `LIVE` requires `ALLOW_LIVE_PAYMENTS_IN_PROD=true` plus configured secrets, and `assertEncryptionConfig()` rejects missing/malformed `APP_ENCRYPTION_KEY`.
- **Upstash Redis Rate-Limit Atomicity (Test 13):** Verified Lua `INCR`/`PEXPIRE` enforcement returns HTTP `429` at threshold.
