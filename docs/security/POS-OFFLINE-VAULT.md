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

## Règles de persistance, sauvegarde distante et restauration multi-appareils

1. Persister uniquement `PosOfflineKeyEnvelopes` et les métadonnées KDF ; jamais la phrase secrète, le code de secours ou la DEK.
2. Le module `posOfflineVaultStorage.ts` stocke les enveloppes chiffrées dans les stores `snapshots` et `queue` de la base dédiée `restomax_pos_offline_vault`.
3. À chaque lecture, déchiffrer avec `decryptPosOfflineRecord`. Un coffre verrouillé doit refuser lecture, écriture et synchronisation.
4. Le code de secours doit être montré une seule fois à l'enrôlement ; demander une confirmation de copie avant de terminer. Ne pas l'envoyer au serveur, aux logs ou à l'analytics.
5. L'enrôlement, le déverrouillage et la récupération sont des parcours explicites dans `PosOfflineVaultGate`. Le coffre est verrouillable manuellement et verrouillé au changement de scope ou au démontage de l'écran POS.
6. Migration IndexedDB : détecter les anciennes données en clair, ne jamais les supprimer avant qu'une copie chiffrée soit écrite et relue avec succès. En cas d'échec, rollback et conserver l'ancienne donnée avec un avertissement bloquant.
- Le bouton **Sauvegarder le coffre en ligne** exporte les enveloppes et enregistrements déjà chiffrés, puis les envoie par fragments de 256 Kio. Le contenu est limité à 16 Mio par sauvegarde ; le client calcule un SHA-256 vérifié par le serveur avant publication.
- API authentifiée sous `/api/restaurant/pos-offline-vault`, permission `pos:use`, isolation tenant par RLS et utilisateur par filtre applicatif. Le serveur ne reçoit ni phrase secrète, ni code de secours, ni DEK en clair.
- Les fragments sont idempotents : réenvoyer un fragment identique est accepté ; un fragment différent au même index est refusé. Une sauvegarde incomplète n'est jamais proposée à la restauration. La nouvelle sauvegarde ne remplace l'ancienne qu'après vérification de son intégrité.
- La migration `202612170101_pos_offline_vault_backups` crée les tables de sauvegarde et applique une politique RLS tenant sur PostgreSQL. Les endpoints imposent aussi le couple utilisateur/restaurant dans chaque requête.
- Une seule sauvegarde complète est conservée par utilisateur et restaurant. Une seule session d'envoi inachevée est autorisée par utilisateur et restaurant ; un nouvel envoi supprime les fragments abandonnés précédents.
- Sur un nouvel appareil, se connecter au même compte utilisateur et au même restaurant, choisir **Restaurer une sauvegarde depuis un autre appareil**, saisir le code de secours et définir une nouvelle phrase secrète. Le client vérifie le hash, déchiffre et authentifie chaque enregistrement avant import dans un profil navigateur vide. La restauration refuse d'écraser des données POS locales chiffrées ou historiques.
- La restauration conserve le même code de secours ; conserver ce code en lieu sûr. Effectuer une nouvelle sauvegarde après toute rotation de phrase secrète afin de mettre à jour l'enveloppe distante.
- Récupération administrateur : sans clé d'escrow organisationnelle, l'administrateur ne peut pas déchiffrer une sauvegarde. Une récupération administrateur du contenu exige une clé privée d'escrow sous KMS et contrôle multi-administrateurs ; ce dépôt ne met pas en place cet escrow.

## Limites

- La sauvegarde distante est déclenchée manuellement depuis le POS ; elle n'est pas automatique après chaque commande ni après chaque synchronisation. Effectuer une sauvegarde après les opérations importantes et avant de changer d'appareil.
- Ce mécanisme est une sauvegarde/restauration ponctuelle, pas une réplication en temps réel de la file hors ligne. Éviter de travailler hors ligne simultanément sur deux appareils ; les commandes créées après la dernière sauvegarde ne sont pas présentes sur l'autre appareil.
- Si l'appareil est détruit avant que les commandes locales non synchronisées ne soient synchronisées, ces commandes sont perdues.
- PBKDF2 est choisi pour sa disponibilité WebCrypto large ; les performances doivent être mesurées sur les terminaux POS ciblés.
- Le chiffrement navigateur ne protège pas contre un poste déjà compromis par un script exécuté dans la même origine pendant que le coffre est déverrouillé.
- Le scope actuel lie le coffre au restaurant et à l'identifiant utilisateur actif ; la file hors ligne d'un autre utilisateur reste inaccessible avec une autre clé.
