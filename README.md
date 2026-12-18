# Resto’MAX

Plateforme SaaS multi-tenant de gestion de restaurants, conçue pour le marché ivoirien et l’UEMOA : caisse POS avec mode hors-ligne, KDS cuisine, commandes QR, Click & Collect, livraison, stocks, fiches techniques, comptabilité, paiements et console Super-Admin. Devise : FCFA (XOF), fuseau : `Africa/Abidjan`.

## Architecture

- **Frontend** : React, TypeScript, Vite, Tailwind CSS, PWA.
- **Backend** : Node.js 22+, Express, TypeScript et WebSocket.
- **Données** : SQLite pour le développement local ; PostgreSQL obligatoire en production, avec isolation multi-tenant et migrations Knex.
- **Temps réel** : WebSocket natif ; Redis ou PostgreSQL LISTEN/NOTIFY en déploiement multi-instance.
- **Déploiement** : serveur Node.js autonome dans Docker. Aucun runtime serverless ou service propriétaire n'est requis.

## Développement local

Prérequis : Node.js 22+ et npm.

```bash
npm ci
cp .env.example .env
npm run dev
```

SQLite est utilisé localement par défaut. Configurez les secrets locaux dans `.env` avant de tester les fonctions d'authentification, d'e-mail ou de paiement.

## Vérifications

```bash
npm run lint
npm run test:unit
npm run test:auth
npm run build
```

## Production autonome

1. Construire l'image avec le `Dockerfile` fourni.
2. Fournir une base PostgreSQL dédiée et persistante.
3. Configurer les variables d'environnement décrites dans `.env.example`. En production, définissez explicitement `APP_URL` en HTTPS, `DATABASE_CLIENT=pg`, `DATABASE_URL`, `JWT_SECRET`, `APP_ENCRYPTION_KEY` et `SUPERADMIN_BOOTSTRAP_SECRET`.
4. Définir `ENABLE_BACKGROUND_CRON=true` sur une instance persistante, ou planifier l'appel authentifié à `/api/cron/run` depuis un ordonnanceur externe.
5. Exécuter les migrations après sauvegarde de la base et validation sur staging : `npm run migrate:latest`.
6. Initialiser le premier Super-Admin s'il n'existe pas encore :
   - **Automatique au déploiement** : définir `SUPERADMIN_INIT_EMAIL` et `SUPERADMIN_INIT_PASSWORD` (12+ caractères en production, optionnellement `SUPERADMIN_INIT_FULL_NAME` et `SUPERADMIN_INIT_PHONE`), puis lancer `npm run superadmin:ensure` ou démarrer directement le serveur (`npm run start`). L'opération est idempotente : si un Super-Admin est déjà actif ou verrouillé, elle ne fait rien. Retirer ensuite `SUPERADMIN_INIT_PASSWORD` des variables d'environnement.
   - **Ou via l'interface web** : définir `SUPERADMIN_BOOTSTRAP_SECRET` (32+ caractères) et ouvrir `/activer-premier-super-admin` dès le premier démarrage.
7. Démarrer avec `npm run start`. Le serveur écoute sur `0.0.0.0` et le port fourni par `PORT` (3000 par défaut).

Le conteneur utilise un utilisateur non privilégié. Les fichiers de données persistants doivent être montés sur un volume adapté si des données locales sont utilisées ; en production, PostgreSQL reste la base recommandée et exigée par défaut.

## Services externes optionnels

Les intégrations métier (SMTP, WhatsApp, Google Maps, Redis, passerelle de paiement et observabilité) sont configurables indépendamment. Elles ne constituent pas des dépendances d'hébergement : désactivez ou configurez chaque intégration selon les fonctionnalités réellement utilisées.

## Sécurité et exploitation

- Ne commitez jamais de secrets.
- Utilisez des secrets distincts et forts par environnement.
- Faites une sauvegarde PostgreSQL avant chaque migration.
- Validez les parcours métier, la restauration POS hors-ligne, les paiements et les webhooks sur staging avant ouverture au public.
- Consultez `docs/security/` pour les procédures de sécurité et le coffre POS hors-ligne.
