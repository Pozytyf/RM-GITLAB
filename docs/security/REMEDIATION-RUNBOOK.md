# Security remediation runbook

This pull request hardens application code. Production credentials, live payment providers and database contents must still be handled in the target environment; they are never changed by a source-code commit.

## Required production configuration

- `JWT_SECRET`: at least 64 cryptographically random characters. Rotate deliberately because rotation invalidates existing JWTs.
- `APP_ENCRYPTION_KEY`: 64 hexadecimal characters (32 random bytes), unique per environment. Do not rotate until existing encrypted values have been re-encrypted with a controlled key-rotation procedure.
- `SUPERADMIN_BOOTSTRAP_SECRET`: at least 32 random characters. Store only in the deployment secret manager; never put it in source control or client configuration.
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

The POS no longer copies snapshots or queued customer/payment data into `localStorage`; if IndexedDB is unavailable, its fallback is memory-only and therefore lasts only for the current page session. IndexedDB records remain browser-origin data and are not yet cryptographically encrypted. Until a dedicated key lifecycle and offline recovery design is implemented, use encrypted full-disk devices, individual OS/browser profiles, automatic screen locking, managed browser policies, and reliable logout on shared terminals. Do not treat this as equivalent to application-level encryption.

## CI and release controls

The new workflow runs TypeScript checks, unit/security tests, a production build, npm audit, CodeQL and Gitleaks. Protect `main` with required status checks and at least one independent review. Review findings from dependency scans before merging; do not bypass failed security jobs.

## Verification after deployment

1. Confirm the demo identities are suspended and their sessions revoked.
2. Confirm the first Super-Admin bootstrap rejects missing/short secrets.
3. Confirm `pay_sim_*` tokens cannot settle payments.
4. Confirm reservation deposits reject missing/wrong amount or currency.
5. Confirm registration and WebSocket handshake limits return 429 under abuse.
6. Inspect the CSP in both the Node-hosted app and Vercel static responses; validate Maps, fonts, payment redirects and PWA functionality.
7. Confirm legacy-secret migration counts reach zero on a subsequent dry run.
8. Review security events and provider webhooks; do not infer payment success from a browser redirect.
