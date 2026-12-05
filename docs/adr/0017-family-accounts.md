# ADR-0017. Comptes famille gérés par le propriétaire

Statut : implémenté sur la branche `a2/family-accounts`, à relire avant fusion. La suppression d'un membre est une porte à sens unique : revue humaine obligatoire.

## Contexte

Le domaine prévoit deux rôles depuis v1 : `owner` (tout) et `member` (bibliothèque en lecture, ses propres playlists, vues et écoutes). Seul le propriétaire existait, créé par `POST /auth/setup`. P5 a besoin de vrais comptes membres ([S10-002](../tickets/S10-002-social-member-preflight.md)), et un serveur familial ne doit pas exposer d'inscription publique.

Toutes les tables qui pointent vers `users` déclarent déjà `ON DELETE CASCADE`, sauf `playlist_items.added_by` en `ON DELETE SET NULL`. Chaque connexion SQLite active `PRAGMA foreign_keys = ON` ([database.ts](../../apps/server-effect/src/db/database.ts)).

## Décision

1. **Enrôlement par le propriétaire uniquement.** `POST /api/v1/users` crée un `member`, avec les règles du setup (identifiant 1 à 64 caractères sans espace au début ni à la fin, mot de passe 1 à 256, nom affiché 1 à 128, défaut = identifiant). L'identifiant est unique sans tenir compte de la casse : un doublon répond `409 username_taken`. Aucune inscription publique, aucune invitation, aucune promotion ni rétrogradation de rôle.
2. **Le compte propriétaire est unique et protégé.** `PATCH` et `DELETE /api/v1/users/{userId}` ne gèrent que des membres ; viser le propriétaire répond `409 owner_protected`. Le propriétaire modifie son profil par `PATCH /auth/me`.
3. **Mot de passe.** Un membre change le sien par la route existante `PATCH /auth/me`, avec son mot de passe actuel. Le propriétaire peut le réinitialiser par `PATCH /api/v1/users/{userId}` ; la réinitialisation supprime, dans la même transaction, toutes les sessions du membre, ses lecteurs de transfert d'écoute et son mot de passe Subsonic (le membre en génère un nouveau depuis ses réglages), puis ferme ses flux SSE ouverts.
4. **Jetons d'API.** Il n'existe pas de jeton par compte. Le jeton `SONAR_API_TOKEN` est une clé du serveur, équivalente au propriétaire, utilisée par le MCP et l'automatisation. Elle n'est pas révoquée par une action sur un membre, et les routes de gestion des comptes ne l'acceptent pas : elles exigent une session cookie du propriétaire et le CSRF.
5. **Suppression d'un membre.** Une seule instruction `DELETE FROM users WHERE id = ? AND role = 'member'`, dans une transaction, laisse les clés étrangères supprimer :

   | Table | Effet |
   | --- | --- |
   | `sessions` | supprimées : toute requête suivante du membre répond `401` |
   | `playback_players`, `playback_offers` | supprimés |
   | `track_favorites`, `plays`, `scrobble_outbox` (par `plays`) | supprimés |
   | `user_settings` (jetons ListenBrainz et Last.fm chiffrés) | supprimé |
   | `playlists`, `playlist_items` de ses playlists | supprimés |
   | `saved_views`, `share_links` | supprimés : ses liens publics cessent de répondre |
   | `acquisition_requests`, `imports` qu'il a créés | supprimés (ces mutations sont réservées au propriétaire, ce cas reste théorique) |
   | `playlist_items.added_by` ailleurs | mis à `NULL`, la piste reste dans la playlist |

   La bibliothèque (pistes, albums, artistes, fichiers), les tags et leurs assertions, les jobs, le cache, le stockage des extensions et toutes les lignes du propriétaire ne sont pas touchés. Les écoutes déjà transmises à Last.fm ou ListenBrainz restent chez ces services. Les sauvegardes antérieures contiennent toujours le membre.
6. **Pas de migration.** Les cascades existantes suffisent. Le numéro `7_family_accounts` reste réservé à cette tranche si une revue impose un changement de schéma.
7. **Frontière d'administration ([S10-006](../tickets/S10-006-admin-read-boundary.md)).** L'export global, les jobs, les imports et les demandes d'acquisition (listes et détails) sont réservés au propriétaire : `403` pour un membre, `401` sans session. Le décompte `playlists` de `GET /library/stats` ne compte plus que les playlists du compte courant. Les tags créés par l'import YouTube Music restent des annotations partagées de la bibliothèque, comme tous les tags (ADR-0006) : un membre les voit, rien n'est supprimé ni migré.

## Conséquences

- Supprimer un membre est irréversible sans restauration complète de la base ; le runbook demande une sauvegarde préalable, et l'interface demande une confirmation.
- Un test d'intégration peuple chaque table liée à `users` pour un membre et pour le propriétaire, supprime le membre, puis vérifie `PRAGMA foreign_key_check`, l'absence de ligne du membre et le nombre inchangé de lignes du propriétaire. Une nouvelle table avec une clé vers `users` doit y être ajoutée.
- L'interface web masque le panneau Famille, l'export et le lien vers les imports pour un membre.
