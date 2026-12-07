# Ticket S18-001 — Corriger les écarts d'audit du portage streamrip

Statut : fait. Correctif `1c36da8c`. Revérifié le 7 décembre 2026 sur le code en place par trois relecteurs indépendants : `pnpm check` vert (148 fichiers, 1127 tests) et `pnpm conformance` à 55/55.

## Objectif

Le portage TypeScript/Effect de `plugins/streamrip` (`b6f99d9`) est arrivé sur `main` avec une cause racine, sept bloqueurs et une série d'écarts de modèle. Ce ticket les ferme. La surface publique ne change qu'à un endroit, documenté plus bas.

## Cause racine

`media.ts` convertissait un échec de téléchargement en succès, puis enregistrait la piste comme téléchargée. Une piste jamais écrite devenait définitive : `isDownloaded` la skippait à chaque relance, et `repair` ne voyait rien à réparer. Les symptômes « `repair` ne converge pas », « `missing: N` sans erreur » et « fichier absent mais `done` » viennent tous de là.

## Bloqueurs

| # | Symptôme | Correctif | Fichier |
| --- | --- | --- | --- |
| 1 | Échec de téléchargement enregistré comme succès, retry impossible | Échec normalisé en `MediaError`, `markDownloaded` seulement après rename, écriture en `.part` puis rename | `src/media.ts` |
| 2 | Déchiffrement Deezer mort sous OpenSSL 3 (`bf-cbc`) | Blowfish-CBC en TypeScript, clé dérivée par XOR des nibbles du md5 | `src/blowfish.ts`, `src/downloadable.ts` |
| 3 | Le texte d'un manifeste HLS était écrit en `.flac` | Résolution des segments, le manifeste n'est jamais écrit | `src/downloadable.ts` |
| 4 | Ids numériques décodés en `""` (album et playlist Deezer vides) | `asId` partout où il s'agit d'un identifiant | `src/metadata.ts` |
| 5 | `NODE_TLS_REJECT_UNAUTHORIZED=0` posé pour tout le process | Supprimé ; `verifySsl` accepté et ignoré | `src/http-client.ts` |
| 6 | Clé de téléchargement sur l'id seul : Qobuz 123 masquait Tidal 123 | Clé composite `(source, media_type, id)` et migration `PRAGMA user_version` | `src/database.ts` |
| 7 | Config illisible écrasée par les défauts, secrets renvoyés en clair | `decodeConfigResult` remonte l'échec, `redactConfig` est la seule sortie | `plugin.ts`, `src/cli.ts` |

## Écarts de modèle corrigés

- Qualité bornée par le schéma, plafond unique `maxQuality = 4` : `defaultQuality: 9` est rejeté au décodage au lieu de produire du MP3, et le niveau 4 de Qobuz rend `"27"` et non le repli `"6"`.
- `samplingRate` Tidal n'est plus fabriqué : il vient du payload ou reste `null`.
- Deezer suit `next` jusqu'à épuisement (album, playlist, artiste) avec un garde-fou de pages.
- Qobuz : mot de passe hors de la query string, jeton validé par un vrai appel.
- Sélection de qualité : jamais au-dessus du niveau demandé, descente explicite sinon.
- Limiteur de débit atomique, délai maximal par requête, reprise bornée sur 429/5xx, `Retry-After` en secondes et en date.
- Last.fm : titre et artiste appariés dans le même item, échecs par piste enregistrés, reprise bornée.
- Chemins : `$&`, `$'` et `$$` d'un titre restent littéraux, troncature par point de code.
- URL : regex ancrées, fetch limité au host canonique du fournisseur.
- CLI : `rip login` persiste vraiment, `--config=PATH` est lu, une erreur sort en 1.
- `repair` ne compte que les lignes réellement supprimées et relit le reste.

## Changement de surface

`database remove-failed` exige désormais `source`, `mediaType` et `id`, et `database list` affiche les trois champs : un id seul supprimait la ligne d'échec de tous les fournisseurs. C'est la signature d'amont (`remove_failed(source, media_type, id)`), documentée dans `plugin.json` et le README du plugin.

## Hors périmètre

- `SourceClient.isLoggedIn` mappe encore un échec de connexion sur `false`.
- Recherche SoundCloud : ni pagination ni plafond de page.
- Fenêtre TOCTOU de la garde de lecture de `rip file` (dossier possédé par l'app).
- Clé et unité du `samplingRate` Tidal : non vérifiables hors ligne.
- `QOBUZ_QUALITY_FORMAT_MAP` sans test unitaire (`qobuz-spoofer.ts` n'a pas de fichier de test).

## Dépendances

Aucune. Le ticket est indépendant de [S18-002](S18-002-porte-lint-plugins.md).

## Critères d'acceptation

1. `pnpm check` vert.
2. `plugins/streamrip` ne contient plus de `as`, de `!` ni de `any`.
3. Chaque bloqueur a un test qui échoue sans le correctif.
4. `pnpm exec tsc -p plugins/tsconfig.json --noEmit` sans erreur.

## Commande de vérification

```bash
pnpm check && pnpm exec vitest run plugins/streamrip/src
```
