# ADR-0017. Comptes famille gérés par le propriétaire

Statut : accepté le 6 décembre 2026 (revue humaine validée). Implémenté sur `main` (contrat 1.2.0), revue indépendante faite le 5 décembre 2026 (correctifs sur la branche `a2/family-review`).

## Contexte

Le domaine prévoit deux rôles depuis v1 : `owner` (tout) et `member` (bibliothèque en lecture, ses propres playlists, vues et écoutes). Seul le propriétaire existait, créé par `POST /auth/setup`. P5 a besoin de vrais comptes membres ([S15-002](../tickets/S15-002-social-member-preflight.md)), et un serveur familial ne doit pas exposer d'inscription publique.

Toutes les tables qui pointent vers `users` déclarent déjà `ON DELETE CASCADE`, sauf trois colonnes en `ON DELETE SET NULL` : `playlist_items.added_by`, `social_room_invitations.recipient_id` et `taste_blends.recipient_id`. La connexion SQLite active `PRAGMA foreign_keys = ON` ([database.ts](../../apps/server-effect/src/db/database.ts)) ; [migrate.test.ts](../../apps/server-effect/src/db/migrate.test.ts) le vérifie.

## Décision

1. **Enrôlement par le propriétaire uniquement.** `POST /api/v1/users` crée un `member`, avec les règles du setup (identifiant 1 à 64 caractères sans espace au début ni à la fin, mot de passe 1 à 256, nom affiché 1 à 128, défaut = identifiant). L'identifiant est unique sans tenir compte de la casse : un doublon répond `409 username_taken`. Aucune inscription publique, aucune invitation, aucune promotion ni rétrogradation de rôle.
2. **Le compte propriétaire est unique et protégé.** `PATCH` et `DELETE /api/v1/users/{userId}` ne gèrent que des membres ; viser le propriétaire répond `409 owner_protected`. Le propriétaire modifie son profil par `PATCH /auth/me`.
3. **Mot de passe.** Un compte change le sien par la route existante `PATCH /auth/me`, avec son mot de passe actuel. Le changement garde la session qui l'a demandé et supprime, dans la même transaction, toutes ses autres sessions, ses lecteurs de transfert d'écoute qui ne sont pas liés à cette session, ses jetons d'API personnels ([ADR-0040](0040-jetons-api-personnels.md)) et son mot de passe Subsonic (avec la clé `apiKey` qui en dépend), puis ferme les flux SSE des autres sessions. Un changement de mot de passe signale souvent une fuite : laisser vivre les autres accès le rendrait inutile. La vérification du mot de passe actuel partage le seau web du compte et de l'adresse avec la connexion : une session volée ne peut pas deviner le mot de passe sans limite pour s'emparer du compte. Les entrées sont toutes validées avant toute écriture, et la transaction relit la session : une session supprimée entre-temps n'aboutit pas. Le jeton opérateur `SONAR_API_TOKEN` n'appartient à aucun compte et n'est pas touché. Une connexion encore en cours avec l'ancien mot de passe n'ouvre pas de session : la session ne s'ouvre que si le haché vérifié est toujours celui du compte. La régénération du mot de passe Subsonic relit la session dans sa transaction, donc une autre session ne peut pas en recréer un juste après le changement. Restent valides : les liens de partage publics déjà créés (à supprimer depuis la page Partages en cas de compromission) et, pendant une fenêtre de quelques millisecondes, un flux SSE d'une autre session qui s'abonne au moment exact du changement. Ce flux reste ouvert jusqu'à ce que le client le ferme et ne reçoit que les événements de lecture du compte ; toute requête de cette session répond `401`. Le propriétaire peut le réinitialiser par `PATCH /api/v1/users/{userId}` ; la réinitialisation supprime, dans la même transaction, toutes les sessions du membre, ses lecteurs de transfert d'écoute, ses jetons d'API et son mot de passe Subsonic (le membre en génère un nouveau depuis ses réglages), puis ferme ses flux SSE ouverts.
4. **Jetons d'API.** Les jetons d'un compte sont décrits par [ADR-0040](0040-jetons-api-personnels.md). Le jeton `SONAR_API_TOKEN` est une clé du serveur, équivalente au propriétaire, utilisée par le MCP et l'automatisation. Elle n'est pas révoquée par une action sur un membre. Les routes de gestion des comptes acceptent la session du propriétaire avec le CSRF, un de ses jetons `full` ou cette clé.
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
   | `subsonic_credentials` | supprimé : ses clients Subsonic sont refusés |
   | `api_tokens` | supprimés : ses scripts sont refusés ([ADR-0040](0040-jetons-api-personnels.md)) |
   | `api_token_addresses` (par `api_tokens`) | supprimées avec ses jetons ([ADR-0041](0041-durcir-les-jetons.md)) |
   | `security_events` | supprimés : ses alertes de sécurité disparaissent avec le compte ([ADR-0041](0041-durcir-les-jetons.md)) |
   | `social_rooms` qu'il héberge, avec leur invitation, leur file et leurs clés d'idempotence | supprimés |
   | `social_room_edit_keys` qu'il a utilisées dans un autre salon | supprimées ; la file du salon ne change pas |
   | `taste_blends` qu'il a envoyées, avec leurs consentements | supprimées |
   | `taste_blend_consents` qu'il a donnés | supprimés |
   | `playlist_items.added_by` ailleurs | mis à `NULL`, la piste reste dans la playlist |
   | `social_room_invitations.recipient_id` d'un salon d'un autre compte | mis à `NULL` : le salon et sa file restent à l'hôte, sans invité ; l'invitation n'est plus acceptable par personne |
   | `taste_blends.recipient_id` d'une fusion d'un autre compte | mis à `NULL` : la fusion n'est plus active (résultat `404`) ; l'expéditeur la voit en attente jusqu'à son expiration d'une heure, comme une invitation à un identifiant inconnu |

   La bibliothèque (pistes, albums, artistes, fichiers), les tags et leurs assertions, les jobs, le cache, le stockage des extensions et toutes les lignes du propriétaire ne sont pas touchés. Le mix hebdomadaire et le récapitulatif n'ont pas de table : ils sont calculés à la demande depuis `plays` et `track_favorites`. Les recherches récentes vivent dans le `localStorage` du navigateur et ne passent jamais par le serveur. Les écoutes déjà transmises à Last.fm ou ListenBrainz restent chez ces services. Les sauvegardes antérieures contiennent toujours le membre.
6. **Pas de migration.** Les cascades existantes suffisent. Le numéro `7` n'est pas utilisé et ne doit jamais l'être : le migrateur ignore tout identifiant inférieur au dernier appliqué, et `8_social_rooms` est déjà publié. Un test de `migrate.test.ts` l'impose.
7. **Abus et énumération.** Les routes de gestion des comptes n'ont pas de limite de débit propre : elles exigent un accès de propriétaire, et le `429` du contrat reste la réponse générique de toutes les routes. La connexion dérive un mot de passe factice quand l'identifiant est inconnu, comme l'authentification Subsonic, pour ne pas révéler les comptes par le temps de réponse ; le message d'erreur est le même dans les deux cas. `409 username_taken` n'est visible que du propriétaire. La création insère le membre en une seule instruction (`INSERT … ON CONFLICT DO NOTHING RETURNING`), donc deux créations simultanées du même identifiant ne peuvent pas aboutir toutes les deux.
8. **Frontière d'administration ([S10-006](../tickets/S10-006-admin-read-boundary.md)).** L'export global, les jobs, les imports et les demandes d'acquisition (listes et détails) sont réservés au propriétaire : `403` pour un membre, `401` sans session. Le décompte `playlists` de `GET /library/stats` ne compte plus que les playlists du compte courant. Les tags créés par l'import YouTube Music restent des annotations partagées de la bibliothèque, comme tous les tags (ADR-0006) : un membre les voit, rien n'est supprimé ni migré.

## Conséquences

- Supprimer un membre est irréversible sans restauration complète de la base ; le runbook demande une sauvegarde préalable, et l'interface demande une confirmation.
- Un test d'intégration ([family.test.ts](../../apps/server-effect/src/http/family.test.ts)) peuple chaque table liée à `users` pour un membre et pour le propriétaire, supprime le membre, puis vérifie `PRAGMA foreign_key_check`, l'absence de ligne du membre et le nombre inchangé de lignes du propriétaire. Il lit `pragma_foreign_key_list` : une nouvelle table avec une clé vers `users` le fait échouer tant qu'elle n'y est pas ajoutée. Un second test supprime un membre invité dans le salon et la fusion du propriétaire et vérifie que le salon reste intact et qu'aucun autre compte n'y entre.
- L'interface web masque le panneau Famille, l'export et le lien vers les imports pour un membre.
- L'invitation sociale cherche l'identifiant exact, sensible à la casse (contrat P5) ; la connexion et l'unicité ne le sont pas. Une invitation à « Lea » pour le compte « lea » ne lie personne. Ce choix appartient au contrat P5 et reste à trancher par un humain.
