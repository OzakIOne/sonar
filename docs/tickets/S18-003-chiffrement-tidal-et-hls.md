# Ticket S18-003 — Déchiffrement Tidal et résolution HLS

Statut : fait. Correctif `3e91db06`. Revérifié le 7 décembre 2026 sur le code en place par trois relecteurs indépendants : `pnpm check` vert (148 fichiers, 1127 tests) et `pnpm conformance` à 55/55 ; la décision d'implémentation est dans l'[ADR-0026](../adr/0026-chiffrement-deezer-en-typescript.md).

## Objectif

Deux chemins du pipeline écrivent des fichiers illisibles en les déclarant réussis. Ce ticket les ferme.

## Constat

| # | Symptôme | Preuve | Fichier |
| --- | --- | --- | --- |
| 1 | Tout titre Tidal chiffré échoue : `createCipheriv("aes-128-ctr", key, nonce)` reçoit le nonce de 8 octets de `:199` et Node lève `ERR_CRYPTO_INVALID_IV` | sonde `node -e` : `THROWS ERR_CRYPTO_INVALID_IV` | `src/downloadable.ts:200` |
| 2 | Un manifeste maître à N variantes télécharge et concatène les N renditions en un seul fichier, puis le tague et l'enregistre `done` | sonde : 2 variantes rendent 2 manifestes et 2 listes de segments | `src/downloadable.ts:20`, `:259` |
| 3 | Les entrées de segments ne sont pas résolues contre l'URL du manifeste (`seg-1.ts` reste relatif) et `#EXT-X-MAP` est ignoré, donc un fMP4 se concatène sans son segment d'init | lecture | `src/downloadable.ts:249` |
| 4 | `isManifestUrl` traite comme manifeste tout chemin contenant `/playlist/` | lecture | `src/downloadable.ts:205` |
| 5 | Les écritures passent par `Effect.promise` : un échec fs devient un défaut, donc non rattrapable par `Effect.catch` | `Effect.promise` en `:183`, `:184`, `:296`-`:301`, `:320` | `src/downloadable.ts` |

## Correctif attendu

1. IV de 16 octets : `Buffer.concat([nonce, Buffer.alloc(8)])`, l'équivalent de `AES.MODE_CTR(nonce=nonce)` de PyCryptodome. Vérifier avec un vecteur connu : chiffrer un clair connu avec cet IV, puis exiger que `decryptMqaFile` le rende exactement.
2. Choisir **une** variante (BANDWIDTH le plus haut dont les CODECS sont acceptés, sinon la première) avant de résoudre ses segments, et ne jamais concaténer deux renditions.
3. Résoudre chaque entrée avec `new URL(entry, manifestUrl)` et préfixer le segment `#EXT-X-MAP`.
4. Ne reconnaître un manifeste que par suffixe `.m3u8` ou `.m3u`, jamais par un segment de chemin.
5. `Effect.tryPromise` avec `DownloadError` sur chaque appel fs et sur les imports dynamiques. Les noms temporaires passent par `Clock.currentTimeMillis` et `crypto.randomUUID`, pas `Date.now()` ni `Math.random()`.

## Hors périmètre

- Le téléchargement réel depuis Qobuz/Tidal : aucune sortie réseau n'est disponible ici.
- La concaténation en mémoire des segments (`Buffer.concat` après relecture) : coût mémoire d'un album hi-res, traité ailleurs.

## Critères d'acceptation

1. Un test échoue sur le code actuel pour chacun des points 1 à 4.
2. `pnpm exec vitest run plugins/streamrip/src/downloadable.test.ts` vert.
3. `pnpm exec tsc -p plugins/tsconfig.json --noEmit` sans erreur sur ces fichiers.
4. `pnpm exec oxfmt --check plugins/streamrip/src/downloadable.ts plugins/streamrip/src/downloadable.test.ts` propre.

## Commande de vérification

```bash
pnpm exec vitest run plugins/streamrip/src/downloadable.test.ts
```
