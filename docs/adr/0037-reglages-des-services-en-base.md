# ADR-0037 — Régler Lidarr et Last.fm depuis l'interface

Statut : accepté le 25 décembre 2026. Porte à double sens : aucune migration, les valeurs vivent dans la table `server_settings` déjà présente. Le retour en arrière efface ces lignes ; les variables d'environnement reprennent la main.

## Contexte

Lidarr et Last.fm ne se réglaient que par variables d'environnement. Le propriétaire devait éditer `compose.yaml` et redémarrer le serveur pour brancher un service, alors que la page « Services externes » (S31) lui montrait déjà leur état.

## Décision

1. Le propriétaire saisit l'adresse, la clé et le dossier racine de Lidarr, et la clé et le secret partagé de Last.fm, dans **Réglages → Bibliothèque → Services externes**.
2. Les valeurs vont dans `server_settings`. La clé Lidarr, la clé et le secret Last.fm sont chiffrés avec `SONAR_SECRET` (AES-256-GCM, la même fonction que les jetons de scrobble).
3. **L'environnement gagne.** Quand `SONAR_LIDARR_URL` est réglée, tout le bloc Lidarr est figé ; quand une variable Last.fm est réglée, tout le bloc Last.fm l'est. L'interface affiche alors « fixé par l'environnement » et la route répond `409 integration_pinned`, comme les dossiers de bibliothèque.
4. Aucune réponse ne renvoie une clé ou un secret, même chiffré. Une clé Lidarr omise garde la clé enregistrée.
5. Lidarr est sondé avant d'enregistrer : une adresse ou une clé fausse répond `422 lidarr_unreachable` et rien n'est écrit. Last.fm n'a pas de sonde sans compte : la clé est vérifiée à la première connexion d'un compte.
6. Chaque usage relit les valeurs à la requête : un changement prend effet sans redémarrage.

## Conséquences

- Changer `SONAR_SECRET` rend les valeurs chiffrées illisibles : le service apparaît non réglé et le propriétaire ressaisit la clé.
- Une sauvegarde de la base contient les clés, chiffrées ; sans `SONAR_SECRET` elles ne servent à rien.
- Les profils de qualité et de métadonnées de Lidarr, les catalogues de recherche externe (Deezer, MusicBrainz et contact), les URLs ListenBrainz / recommandations en ligne et les paroles LRCLIB suivent le même principe dans `server_settings` (ajoutés par [S31-003](../tickets/S31-003-services-et-erreurs-ui.md)), avec priorité stricte à l'environnement.
- Les routes d'écriture touchent des secrets et sont réservées au propriétaire : elles passent une revue humaine.

## Alternatives écartées

- **La base gagne sur l'environnement** : une valeur saisie une fois masquerait pour toujours la configuration déclarée, et un déploiement ne pourrait plus imposer ses valeurs.
- **Clés en clair** : une sauvegarde ou un export de la base suffirait à les lire.
- **Page en lecture seule** : déjà livrée par S31, elle oblige encore à redémarrer le serveur.
