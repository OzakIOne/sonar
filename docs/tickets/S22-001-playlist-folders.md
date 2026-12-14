# Ticket S22-001 — Ranger ses playlists dans des dossiers

Statut : fait. Contrat `05873975`, serveur `277de5f9`, web `ee8cdbc3`. `pnpm check` vert le 14 décembre 2026 (179 fichiers, 1258 tests, contrat 1.3.0 valide) et `pnpm conformance` 57/57, dont les deux contrôles des dossiers (voir « Preuve »).

## Objectif

Livrer la [spec P9](../spec/features/P9-playlist-folders.md) : un compte crée, renomme, ordonne et supprime des dossiers de playlists, et y range n'importe laquelle de ses playlists. Supprimer un dossier ne supprime aucune playlist.

## Dépendances

- [Spec P9](../spec/features/P9-playlist-folders.md), [spec A2](../spec/features/A2-family-accounts.md), [ADR-0017](../adr/0017-family-accounts.md).
- Contrat 1.3.0 : `/api/v1/playlist-folders`, `/api/v1/playlist-folders/{folderId}`, `folderId` sur `Playlist`, `CreatePlaylistRequest` et `UpdatePlaylistRequest`.
- Migration `13_playlist_folders` ; `12_artist_follows` arrive en parallèle et doit être livrée dans la même version.

## Critères d'acceptation

1. Contrat 1.3.0 additif, `scripts/check-contract.rb` connaît les deux chemins, `@sonar/api-client` régénéré, `GET /openapi.json` identique au fichier gelé.
2. Créer, lire, renommer, repositionner et supprimer un dossier ; la liste suit `position`. Un nom vide après suppression des espaces répond `422 invalid_body`.
3. Supprimer un dossier qui contient une playlist manuelle et une playlist automatique répond `204` ; les deux playlists existent toujours, avec `folderId: null` et le même contenu.
4. Un membre ne voit pas les dossiers du propriétaire, reçoit `404 playlist_folder_not_found` sur le dossier du propriétaire et ne peut pas y ranger sa playlist. Supprimer le membre supprime ses dossiers.
5. La migration s'applique sur une base peuplée sans réécrire les playlists, et ne fait rien sur une base neuve qui a déjà la table.
6. Web : dossiers repliables au clavier sur la page Playlists, création, renommage, montée, descente, suppression confirmée ; **Déplacer vers un dossier** dans le menu d'une playlist.
7. Conformance : cycle de vie d'un dossier, déplacement d'une playlist et suppression qui la ramène à la racine, validés contre le schéma OpenAPI.

## Commande de vérification

```bash
pnpm exec vitest run apps/server-effect/src/http/playlist-folders.test.ts apps/server-effect/src/db/migrate.test.ts apps/web/src/effect-pages/playlists.test.ts
pnpm check
pnpm conformance
```

## Hors périmètre

- Sous-dossiers, glisser-déposer, ordre manuel des playlists dans un dossier.
- Export JSON et API Subsonic.

## Preuve

- `apps/server-effect/src/http/playlist-folders.test.ts` : cycle de vie, ordre par `position`, noms invalides, suppression d'un dossier qui contient une playlist manuelle et une playlist automatique gelée (toutes deux conservées, `folderId: null`, `updatedAt` et contenu inchangés), isolation entre comptes famille et suppression en cascade avec le membre.
- `apps/server-effect/src/http/family.test.ts` couvre `playlist_folders.owner_id` dans la suppression d'un membre.
- `apps/server-effect/src/db/migrate.test.ts` : `13_playlist_folders` sur une base peuplée sans réécrire les playlists, sans violation de clé étrangère, rejouable ; un `12_artist_follows` ajouté plus tard s'intercale avant 13 sur une base neuve.
- Conformance : `playlist folders: lifecycle, move and delete back to the root` et `family: a member cannot read or use the owner's playlist folders`.
- Web : `playlists.test.ts` (création, renommage, montée, suppression confirmée, `aria-expanded` des dossiers, groupe « Sans dossier ») et `playlist-detail.test.ts` (**Déplacer vers un dossier**).
- Correctifs de revue (`57977578`, `16ca7426`) : `pnpm --filter @sonar/server-effect db:rollback` annule `13_playlist_folders` puis `12_artist_follows` (testé dans `migrate.test.ts`, procédure dans le runbook) ; `playlist-folders.test.ts` prouve qu'un `PATCH`/`DELETE` d'un membre sur le dossier du propriétaire répond `404` sans rien changer.
- `pnpm check` vert après la revue indépendante (lint:effect:ast, test:effect:ast, fmt:check, check:contract, lint+typecheck, test : 183 fichiers, 1281 tests) et `pnpm conformance` : 59/59 checks passed, le 14 décembre 2026.
