# Ticket S14-008 — Annotations par compte, lecture en cours, files et signets

Statut : à faire.

## Objectif

Implémenter les étoiles d'album et d'artiste, les notes 0..5, les listes d'albums `starred`/`highest`, `getNowPlaying` en mémoire, les files sauvegardées (classique et OpenSubsonic par index) et les signets, isolés par compte.

## Hors périmètre

- Partages, radios, gestion des comptes et scan (S14-009).

## Dépendances

- S14-006, S14-007.

## Critères d'acceptation

1. `star` / `unstar` acceptent `id` (piste, album ou artiste), `albumId`, `artistId` ; un identifiant inconnu répond 70 sans rien écrire. `getStarred` et `getStarred2` rendent artistes, albums et pistes étoilés du compte.
2. `setRating` enregistre 1..5 sur piste, album ou artiste et efface à 0 ; hors 0..5 → 0 ; inconnu → 70. `getAlbumList`/`getAlbumList2` supportent `starred` et `highest`.
3. `scrobble` avec `submission=false` alimente `getNowPlaying` en mémoire (expiration durée + 60 s, par compte et client `c`) ; `getNowPlaying` ne renvoie que les entrées du compte appelant, même pour le propriétaire.
4. `getPlayQueue` / `savePlayQueue` / `getPlayQueueByIndex` / `savePlayQueueByIndex` gèrent la file par compte (≤ 5 000 pistes, validation de `current` / `currentIndex`, suppression sans `id`, nettoyage si piste supprimée).
5. `getBookmarks` / `createBookmark` / `deleteBookmark` gèrent les signets par piste et par compte.
6. Tests HTTP Vitest XML + JSON incluant l'isolation entre comptes et l'expiration de `getNowPlaying`.

## Commande de vérification

```bash
pnpm --filter @sonar/server-effect test -- src/http/subsonic-annotations.test.ts
```
