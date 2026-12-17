# POS offline vault — design et déploiement

## État de cette livraison

Le module `src/restaurant/pos/posOfflineCrypto.ts` fournit les primitives cryptographiques côté navigateur :
- DEK aléatoire AES-256-GCM par profil POS ;
- enveloppe de la DEK sous une phrase secrète via PBKDF2-SHA-256 (600 000 itérations, sel 128 bits) ;
- enveloppe indépendante sous un code de secours aléatoire de 256 bits ;
- déverrouillage, récupération et rotation de phrase secrète ;
- chiffrement authentifié des enregistrements avec AAD liant profil, store et identifiant ;
- clé active non extractible conservée uniquement en mémoire et effaçable avec `lockPosOfflineVault()`.

**Ce module n'est pas encore branché sur `posOfflineDb.ts` ni sur l'interface POS.** Les données IndexedDB existantes ne sont donc pas encore chiffrées par cette livraison. Ne pas activer en production ni présenter cette étape comme une protection effective du stockage avant intégration et tests de bout en bout.

## Contrat de persistance à appliquer à l'intégration

1. Persister uniquement `PosOfflineKeyEnvelopes` et les métadonnées KDF ; jamais la phrase secrète, le code de secours ou la DEK.
2. Remplacer les valeurs brutes des stores IndexedDB `snapshots` et `queue` par les enveloppes retournées par `encryptPosOfflineRecord`.
3. À chaque lecture, déchiffrer avec `decryptPosOfflineRecord`. Un coffre verrouillé doit refuser lecture, écriture et synchronisation.
4. Le code de secours doit être montré une seule fois à l'enrôlement ; demander une confirmation de copie avant de terminer. Ne pas l'envoyer au serveur, aux logs ou à l'analytics.
5. L'enrôlement et la récupération doivent être des parcours explicites de l'interface. Verrouiller à la déconnexion, au changement de profil POS et à la fermeture de session applicative.
6. Migration IndexedDB : détecter les anciennes données en clair, ne jamais les supprimer avant qu'une copie chiffrée soit écrite et relue avec succès. En cas d'échec, rollback et conserver l'ancienne donnée avec un avertissement bloquant.
7. Sauvegarde distante : ajouter une API authentifiée qui accepte uniquement des blobs chiffrés, avec tenant/user/device binding, limites de taille, TTL, idempotence, anti-rejeu, audit et suppression après synchronisation métier. Le serveur ne doit jamais recevoir le secret de récupération.
8. Récupération sur nouvel appareil : restaurer le blob opaque, puis déverrouiller avec le code de secours et créer une nouvelle enveloppe phrase secrète.
9. Récupération administrateur : sans clé d'escrow organisationnelle, l'administrateur peut autoriser un ré-enrôlement mais ne peut pas déchiffrer une sauvegarde. Une récupération administrateur du contenu exige une clé privée d'escrow sous KMS et contrôle multi-administrateurs ; ce dépôt ne met pas en place cet escrow.

## Limites

- Si l'appareil est détruit avant que la sauvegarde chiffrée ne soit transmise, les commandes locales non synchronisées sont perdues.
- PBKDF2 est choisi pour sa disponibilité WebCrypto large ; les performances doivent être mesurées sur les terminaux POS ciblés.
- Le chiffrement navigateur ne protège pas contre un poste déjà compromis par un script exécuté dans la même origine pendant que le coffre est déverrouillé.
