# Security remediation runbook

This pull request hardens application code. Production credentials, live payment providers and database contents must still be handled in the target environment; they are never changed by a source-code commit.

## Required production configuration

- `JWT_SECRET`: at least 64 cryptographically random characters. Rotate deliberately because rotation invalidates existing JWTs.
- `APP_ENCRYPTION_KEY`: 64 hexadecimal characters (32 random bytes), unique per environment. Do not rotate until existing encrypted values have been re-encrypted with a controlled key-rotation procedure.
- `SUPERADMIN_BOOTSTRAP_SECRET`: at least 32 random characters. Store only in the deployment secret manager; never put it in source control or client configuration.
- `SUPERADMIN_INIT_EMAIL` / `SUPERADMIN_INIT_PASSWORD`: optional deployment-time provisioning credentials (12+ characters password in production). Executed idempotently on boot or via `npm run superadmin:ensure` only when no non-demo Super-Admin is yet initialized/locked; remove `SUPERADMIN_INIT_PASSWORD` once initial deployment completes.
- `ALLOW_SIMULATED_PAYMENTS`: unset or `false`. The application now rejects simulated payment tokens in production-like runtimes even if this flag is accidentally `true`.
- `PAYMENT_MODE`: use `LIVE` only after provider credentials, webhook signature verification and callback URLs have been validated.

## Existing demo accounts

Migration `202612170041_revoke_seeded_demo_accounts` suspends the known seeded demo identities, increments their token versions and revokes their sessions. It deliberately does not delete historical demo tenant data. Review production audit logs after migration and verify that no seeded identity can authenticate.

## Historical plaintext secrets

The repository includes a guarded migration utility. Run it first in dry-run mode against a restored, isolated production backup:

```sh
npm run security:reencrypt-secrets
```

Review the counts only; the utility never prints secret values. After validating a recoverable PostgreSQL backup and a successful restore test, run:

```sh
npm run security:reencrypt-secrets -- --apply --backup-file=/secure/path/backup.dump --backup-verified
```

Do not run `--apply` without a verified backup. Confirm the resulting encrypted values and test payment, SMTP and WhatsApp integrations. Restrict access to backup files because backups may contain plaintext historical credentials.

## POS offline storage

The POS requires its offline vault to be unlocked before loading its offline cache or queue. Snapshots and queued orders are stored in a dedicated IndexedDB database using AES-256-GCM, with the data-encryption key wrapped by a passphrase (PBKDF2-SHA-256) and a separately generated recovery code. The vault is scoped to restaurant and active user, and locks on POS screen exit/profile change or manual lock. Legacy plaintext rows from both IndexedDB and the previous localStorage fallback are copied, read back and verified before the old rows/keys for that restaurant are removed. If IndexedDB is unavailable, the compatibility fallback is memory-only and is discarded with the page session; plaintext is never written to localStorage. Since the legacy queue did not identify an operator, its first migration binds the existing queue to the user who completes the first vault unlock; confirm the intended operator before that first unlock. If IndexedDB or WebCrypto is unavailable, the secured POS flow fails closed. The POS toolbar provides a manual encrypted remote backup (16 MiB maximum, uploaded in 256 KiB chunks with a SHA-256 integrity check). Restore on a new device by signing in as the same user in the same restaurant, choosing the remote-restore flow, entering the recovery code and setting a new local passphrase. The server stores only encrypted envelopes and ciphertext, never the recovery code or passphrase. Backups are manual, not continuous: trigger a fresh backup after important changes and after rotating the passphrase. This is snapshot backup/restore, not real-time offline queue replication; do not work offline on two devices simultaneously because orders created after the latest backup are not present on the other device. The most recent complete backup replaces the previous one only after verification. Device encryption, individual OS/browser profiles and managed browser policies remain recommended because browser-side encryption cannot protect data from same-origin script execution while unlocked.

## CI and release controls

The new workflow runs TypeScript checks, unit/security tests, a production build, npm audit, CodeQL and Gitleaks. Protect `main` with required status checks and at least one independent review. Review findings from dependency scans before merging; do not bypass failed security jobs.

## Verification after deployment

1. Confirm the demo identities are suspended and their sessions revoked.
2. Confirm the first Super-Admin bootstrap rejects missing/short secrets.
3. Confirm `pay_sim_*` tokens cannot settle payments.
4. Confirm reservation deposits reject missing/wrong amount or currency.
5. Confirm registration and WebSocket handshake limits return 429 under abuse.
6. Inspect the CSP delivered by the Node.js application and any configured reverse proxy; validate Maps, fonts, payment redirects and PWA functionality.
7. Confirm legacy-secret migration counts reach zero on a subsequent dry run.
8. Review security events and provider webhooks; do not infer payment success from a browser redirect.
