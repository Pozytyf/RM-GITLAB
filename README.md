# Resto’MAX — Plateforme SaaS Multi-Tenant de Gestion de Restaurants

Application SaaS complète destinée à la restauration (marché ivoirien & UEMOA — devise **FCFA / XOF**, fuseau **`Africa/Abidjan`**) : caisse POS avec mode hors-ligne, affichage cuisine KDS, prise de commande QR à table, boutique Click & Collect / Livraison, gestion des stocks et fiches techniques, comptabilité & clôture Z, paiements en ligne universels (Wave, Orange Money, MTN MoMo, Carte) et console Super-Admin.

---

## Architecture technique

- **Frontend** : React 19, TypeScript, Vite, Tailwind CSS v4, `react-router-dom`, `i18next` (`fr` / `en`), PWA + mode POS hors-ligne (`IndexedDB` + repli `localStorage`).
- **Backend** : Node.js, Express, TypeScript (`server.ts` + `src/server/app.ts`), journalisation JSON structurée (`src/server/logger.ts`), en-têtes `X-Request-Id`.
- **Base de données** :
  - **Développement / Autonome** : SQLite (`better-sqlite3` via Knex dans `./data/restomax.db` ou `:memory:`), aucune infrastructure externe requise.
  - **Production** : PostgreSQL via Knex (`DATABASE_CLIENT=pg`, `DATABASE_URL`) avec RLS multi-tenant (`runWithTenantContext` → `SET LOCAL app.current_tenant_id`) et migrations réversibles (`src/server/migrations/`).
- **Temps réel** : Bus WebSocket natif (`/ws`) avec support mono-instance autonome et option Redis / PostgreSQL `LISTEN/NOTIFY` en cluster.
- **Paiements & sécurité financière** : Passerelle universelle configurable (`src/server/services/paymentGatewayService.ts`), vérification serveur stricte des montants, signature HMAC-SHA256 (`x-payment-signature`), table `payment_webhook_events` et idempotence.

---

## Démarrage local

1. Installer les dépendances :
   ```bash
   npm install
   ```
2. (Optionnel) Copier `.env.example` vers `.env` pour personnaliser `JWT_SECRET` ou connecter PostgreSQL. En mode développement local, SQLite fonctionne immédiatement sans compte externe.
3. Lancer l’application complète (API Express + WebSocket + Vite sur le port `3000`) :
   ```bash
   npm run dev
   ```

---

## Commandes utiles

```bash
npm run lint        # Vérification TypeScript
npm run test:unit   # Suite de tests unitaires et routes (SQLite :memory:)
npm run test:auth   # Suite de tests d’authentification Jest
npm run build       # Build frontend production (dist/)
npm run migrate:latest
npm run migrate:rollback
```

---

## Déploiement direct sur Vercel

Le dépôt inclut `vercel.json` (SPA Vite + API Serverless Express `/api/index.ts` + tâche Cron `/api/cron/run`).

Variables d’environnement obligatoires à définir dans **Vercel → Project Settings → Environment Variables** :

- `DATABASE_CLIENT` = `pg`
- `DATABASE_URL` = URL PostgreSQL managé (Neon, Supabase, Vercel Postgres…) avec rôle applicatif non-superuser
- `DATABASE_SSL` = `true`
- `JWT_SECRET` = chaîne aléatoire d’au moins 32–64 caractères
- `APP_ENCRYPTION_KEY` = clé hexadécimale de 64 caractères (AES-256-GCM)
- `CRON_SECRET` = secret aléatoire pour sécuriser `/api/cron/run`
- `APP_URL` = `https://votre-domaine.vercel.app` *(optionnel sur Vercel : détection automatique via `VERCEL_PROJECT_PRODUCTION_URL` / `VERCEL_URL` si absent)*
- `VITE_DISABLE_WS` = `true` *(recommandé sur Vercel pour éviter les tentatives `/ws` inutiles, le rafraîchissement HTTP automatique prenant le relais)*

