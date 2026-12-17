# POS offline vault — design et déploiement

## État de cette livraison

Le module `src/restaurant/pos/posOfflineCrypto.ts` fournit les primitives cryptographiques côté navigateur :
- DEK aléatoire AES-256-GCM par profil POS ;
- enveloppe de la DEK sous une phrase secrète via PBKDF2-SHA-256 (600 000 itérations, sel 128 bits) ;
- enveloppe indépendante sous un code de secours aléatoire de 256 bits ;
- déverrouillage, récupération et rotation de phrase secrète ;
- chiffrement authentifié des enregistrements avec AAD liant profil, store et identifiant ;
- clé active non extractible conservée uniquement en mémoire et effaçable avec `lockPosOfflineVault()`.

**Le chiffrement est maintenant branché au flux POS** via `posOfflineVaultStorage.ts` et `PosOfflineVaultGate.tsx`. Le POS exige un déverrouillage avant de charger le cache ou la file hors ligne. Les snapshots et commandes en attente sont enregistrés dans une base IndexedDB dédiée sous AES-256-GCM ; les enveloppes de clé sont conservées séparément dans IndexedDB. Le coffre est lié au couple restaurant/utilisateur, verrouillé lors du changement de profil et à la sortie de l’écran POS, et peut être verrouillé manuellement.

La migration de l’ancienne base `restomax_pos_offline` copie les snapshots et la file dans le nouveau stockage, relit et vérifie les données déchiffrées, puis supprime uniquement les anciennes lignes du restaurant concerné. L’ancien format ne distinguait pas les opérateurs : la file historique est donc rattachée au profil qui effectue le premier déverrouillage. Vérifiez ce profil avant la migration. Si une copie ou une vérification échoue, la migration s’arrête et les lignes historiques ne sont pas supprimées.

## Contrat de persistance à appliquer à l'intégration

1. Persister uniquement `PosOfflineKeyEnvelopes` et les métadonnées KDF ; jamais la phrase secrète, le code de secours ou la DEK.
2. Le module `posOfflineVaultStorage.ts` stocke les enveloppes chiffrées dans les stores `snapshots` et `queue` de la base dédiée `restomax_pos_offline_vault`.
3. À chaque lecture, déchiffrer avec `decryptPosOfflineRecord`. Un coffre verrouillé doit refuser lecture, écriture et synchronisation.
4. Le code de secours doit être montré une seule fois à l'enrôlement ; demander une confirmation de copie avant de terminer. Ne pas l'envoyer au serveur, aux logs ou à l'analytics.
5. L'enrôlement, le déverrouillage et la récupération sont des parcours explicites dans `PosOfflineVaultGate`. Le coffre est verrouillable manuellement et verrouillé au changement de scope ou au démontage de l'écran POS.
6. Migration IndexedDB : détecter les anciennes données en clair, ne jamais les supprimer avant qu'une copie chiffrée soit écrite et relue avec succès. En cas d'échec, rollback et conserver l'ancienne donnée avec un avertissement bloquant.
7. Sauvegarde distante : ajouter une API authentifiée qui accepte uniquement des blobs chiffrés, avec tenant/user/device binding, limites de taille, TTL, idempotence, anti-rejeu, audit et suppression après synchronisation métier. Le serveur ne doit jamais recevoir le secret de récupération.
8. Récupération sur nouvel appareil : restaurer le blob opaque, puis déverrouiller avec le code de secours et créer une nouvelle enveloppe phrase secrète.
9. Récupération administrateur : sans clé d'escrow organisationnelle, l'administrateur peut autoriser un ré-enrôlement mais ne peut pas déchiffrer une sauvegarde. Une récupération administrateur du contenu exige une clé privée d'escrow sous KMS et contrôle multi-administrateurs ; ce dépôt ne met pas en place cet escrow.

## Limites

- Aucune sauvegarde distante opaque n'est encore implémentée : le code de secours ne suffit pas à lui seul à restaurer un coffre sur un nouvel appareil sans disposer aussi des enveloppes de clé sauvegardées.
- Si l'appareil est détruit avant que les commandes locales non synchronisées ne soient synchronisées, ces commandes sont perdues.
- PBKDF2 est choisi pour sa disponibilité WebCrypto large ; les performances doivent être mesurées sur les terminaux POS ciblés.
- Le chiffrement navigateur ne protège pas contre un poste déjà compromis par un script exécuté dans la même origine pendant que le coffre est déverrouillé.
- Le scope actuel lie le coffre au restaurant et à l'identifiant utilisateur actif ; la file hors ligne d'un autre utilisateur reste inaccessible avec une autre clé.
