# Ticket S18-006 — Clients fournisseurs : horloge, qualité, pagination

Statut : fait. Correctif `30f58802`, livré avec [S18-009](S18-009-modele-lastfm-metadonnees-url.md) dans le même commit parce que les deux tickets touchent le même canal d'erreur typé. Revérifié le 7 décembre 2026 sur le code en place par trois relecteurs indépendants : `pnpm check` vert (148 fichiers, 1127 tests) et `pnpm conformance` à 55/55.

## Objectif

Quatre écarts de comportement fournisseur, dont un qui casse le téléchargement avec la configuration par défaut.

## Constat

| # | Symptôme | Fichier |
| --- | --- | --- |
| 1 | `SourceClient.maxQuality` est défini quatre fois (`:47`, `:332`, `:642`, `:914`) et lu nulle part. Un `defaultQuality: 4` avec `lowerQualityIfNotAvailable: false` échoue sur **chaque** piste Tidal (« Unsupported Tidal quality 4 ») et sur chaque piste Deezer au-dessus de 2 | `src/clients.ts` |
| 2 | `lowerQualityIfNotAvailable` est honoré pour Tidal (`:702`) et Deezer (`:856`) mais jamais pour Qobuz : demander le niveau 4 sur un album 16 bits fait échouer la piste au lieu de descendre | `src/clients.ts:417` |
| 3 | Les horodatages viennent de `Date.now()` : signature et expiration du jeton Qobuz, TTL de session, signature du spoofer. Les tests pilotent `TestClock`, donc ce chemin n'est pas testable | `src/clients.ts:418`, `:479`, `:484` ; `src/qobuz-spoofer.ts:117` |
| 4 | La pagination Deezer rejoue l'URL `next` fournie par le serveur à travers `requestUrl`, qui attache le cookie `arl` : un identifiant de session part vers l'hôte que la réponse nomme | `src/clients.ts:804`, `:733` |
| 5 | La recherche SoundCloud envoie `linked_partitioning=1` et ne lit jamais `next_href` : plafonnée à une page | `src/clients.ts:1197` |
| 6 | Les pages Qobuz se déduisent du `total` de la réponse sans plafond, alors que Tidal et Deezer s'arrêtent à `MAX_PAGES` | `src/clients.ts:296`, `:318`, `:372`, `:401` |
| 7 | `ClientRegistry.getClient` construit un client neuf à chaque appel (connexion, scraping de `getAppIdAndSecrets`, sondes de secrets) et n'a aucun appelant : `media.ts:663` appelle `makeClient` directement | `src/clients.ts:1257` |

## Correctif attendu

1. Borner la qualité demandée par le client avant l'envoi : `Math.min(quality, client.maxQuality)`, et une descente explicite quand `lowerQualityIfNotAvailable` est vrai.
2. Boucle de descente Qobuz 4 → 3 → 2 comme Tidal, échec explicite seulement quand aucune variante ne convient.
3. `const now = yield* Clock.currentTimeMillis` partout où un horodatage est produit ; le spoofer reçoit l'instant en paramètre.
4. Épingler `next` sur `https://api.deezer.com` avant de le rejouer : un `next` d'un autre hôte est refusé, jamais requêté avec le cookie.
5. Suivre `next_href` pour la recherche SoundCloud, avec le même plafond `MAX_PAGES`.
6. Appliquer `MAX_PAGES` aux chemins Qobuz.
7. Un client par source et par run : soit `ClientRegistry` est branché avec un cache, soit il est supprimé. Pas de code mort qui refait une connexion.

## Hors périmètre

- Le décodage des charges fournisseur par `Schema` (chantier de modèle).
- Le plafond de 300 résultats de l'API Deezer en recherche : comportement de l'API.
- `SourceClient.isLoggedIn` qui mappe une panne réseau sur `false`.

## Critères d'acceptation

1. Un test exige que `quality: 4` sur Tidal produise une demande de niveau 3, pas une erreur.
2. Un test Qobuz exige la descente 4 → 2 et l'échec explicite seulement hors variantes.
3. Aucun `Date.now()` ne reste dans ces deux fichiers ; un test à `TestClock` fixe la signature.
4. Un test sert un `next` vers un hôte tiers et exige le refus, cookie non envoyé.
5. Un test SoundCloud exige deux pages lues.
6. `pnpm exec vitest run plugins/streamrip/src/clients.test.ts` vert.

## Commande de vérification

```bash
pnpm exec vitest run plugins/streamrip/src/clients.test.ts
```
