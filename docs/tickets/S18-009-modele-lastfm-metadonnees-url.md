# Ticket S18-009 — Modèle Last.fm, métadonnées et URL

Statut : fait. Correctif `30f58802`, livré avec [S18-006](S18-006-clients-fournisseurs-horloge-qualite.md) dans le même commit parce que les deux tickets touchent le même canal d'erreur typé. Revérifié le 7 décembre 2026 sur le code en place par trois relecteurs indépendants : `pnpm check` vert (148 fichiers, 1127 tests) et `pnpm conformance` à 55/55.

## Objectif

Last.fm dépend d'un balisage qu'aucun test ne fige, écrit des identifiants qui ne sont pas des identifiants, et deux fabriques de métadonnées lèvent au lieu d'échouer dans le canal typé.

## Constat

| # | Symptôme | Fichier |
| --- | --- | --- |
| 1 | Les paires titre/artiste ne se lisent que via un attribut `title=` **entre guillemets doubles** sur la balise qui porte la classe. Un `title` sur le `<a>` imbriqué, un texte de cellule, ou des attributs à guillemets simples font échouer toute la playlist. Aucune fixture réelle n'existe | `src/lastfm.ts:100`-`:110` |
| 2 | Une page qui n'ajoute aucune piste nouvelle mais annonce d'autres pages n'est pas une erreur : la garde anti-troncature ne se déclenche qu'à 5000 pistes, donc une playlist de 300 pistes servie deux fois rend 30 pistes en `done` | `src/lastfm.ts:163`, `:173` |
| 3 | `markFailed({ id: failure.query })` écrit une requête de recherche comme identifiant de téléchargement | `src/lastfm.ts:332` |
| 4 | La déduplication sur `title\0artist` fusionne deux entrées distinctes de même paire | `src/lastfm.ts:163` |
| 5 | `requiredId` lève au lieu de rendre une `ClientError` : une charge sans identifiant tue la fibre en défaut, non rattrapable par `Effect.catch`, et le seul test l'assied par `toThrow` | `src/metadata.ts:52` |
| 6 | `lastSegmentOf` accepte le segment de type : `https://www.qobuz.com/us-en/album/` rend `itemId: "album"`, une forme que le plugin ne peut jamais servir | `src/parse-url.ts:80` |
| 7 | `restrictToAscii` supprime au lieu de translittérer et rend l'original quand le filtre vide la chaîne : `Sigur Rós` → `Sigur Rs`, `Ágætis` → `gtis`, `日本語` → `日本語` | `src/filepath-utils.ts:17` |
| 8 | Les deux fusions imbriquées de `sampleAlbum` sont mortes : le `...overrides` final remplace `info` et `album` en entier, donc une surcharge imbriquée partielle est écrasée sans bruit | `src/test-helpers.ts:40`, `:47` |

## Correctif attendu

1. Lire la cellule : attribut `title` sur la balise ou sur un descendant, sinon le texte de la cellule ; accepter les deux sortes de guillemets. Ajouter une fixture de page réelle (deux entrées, une avec `title`, une sans).
2. Une page sans piste nouvelle alors qu'une page suivante est annoncée est une erreur, pas une fin de playlist.
3. Last.fm n'écrit plus d'identifiant qui n'en est pas un : la piste non résolue est rapportée dans `failures`.
4. La déduplication garde un discriminant stable par entrée, ou disparaît : deux entrées de même paire restent deux entrées.
5. `requiredId` et `requireAlbum` rendent une `ClientError` dans le canal d'erreur ; le test passe par `Effect.flip`, pas par `toThrow`.
6. Un identifiant manquant rend `null` plutôt que le segment de type.
7. Translittérer par rejet des diacritiques (NFD) puis repli explicite, et ne jamais rendre l'original quand le filtre vide la chaîne.
8. `sampleAlbum` fusionne `info` et `album` après le spread de surface.

## Hors périmètre

- La refonte de `streamrip.test.ts`, qui duplique la couverture de quatre modules.
- Une translittération complète du CJK : hors de portée sans dépendance, et la règle maison exige une justification par dépendance.

## Critères d'acceptation

1. Un test échoue sur le code actuel pour les points 1, 2, 5, 6 et 7.
2. La fixture Last.fm est un fichier, plus une chaîne reconstruite dans le test.
3. `pnpm exec vitest run plugins/streamrip/src/lastfm.test.ts plugins/streamrip/src/metadata.test.ts plugins/streamrip/src/parse-url.test.ts plugins/streamrip/src/filepath-utils.test.ts` vert.

## Commande de vérification

```bash
pnpm exec vitest run plugins/streamrip/src/lastfm.test.ts plugins/streamrip/src/metadata.test.ts plugins/streamrip/src/parse-url.test.ts plugins/streamrip/src/filepath-utils.test.ts
```
