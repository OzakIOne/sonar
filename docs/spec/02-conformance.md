# Conformité — ce qui décide qu'un backend est valide

La conformité est le **juge du contrat**. Elle ne teste pas des détails d'implémentation : elle teste le contrat observable par le client. L'arène qui en avait fait un prérequis éliminatoire ([ADR-0010](../adr/0010-arena.md)) est close ([ADR-0025](../adr/0025-cloture-arene-backend-effect.md)) ; la suite reste la porte de sortie de toute évolution du contrat.

## Emplacement

```
packages/conformance/
  fixtures/library/        # 12 pistes, 3 albums, 4 artistes, 2 pochettes
  fixtures/manifest.json   # ce que les fixtures contiennent exactement
  src/                     # runner + validators + suites
  report/                  # sortie JSON, jamais commitée
```

## Fixtures

Générées par `pnpm conformance:fixtures` (ffmpeg) et versionnées en binaire :

| Album | Année | Pistes | Particularités |
| --- | --- | --- | --- |
| `Nuit Blanche` | 2023 | 4 | `fr`, énergie 4, genres rap-fr |
| `Salle Commune` | 2019 | 4 | `fr`, énergie 2, compilation |
| `Late Night Drive` | 2025 | 4 | `en`, énergie 3, une piste `remix` dans le titre |

Contraintes : durée 6–10 s, FLAC + un m4a, noms avec accents, un featuring `A & B`, une pochette PNG. Le manifeste fixe titres, artistes, durées, ISRC, tags attendus. Aucun test ne dépend d'un ID généré par le serveur : les IDs se récupèrent par l'API.

## Démarrage d'un backend

```bash
SONAR_LIBRARY_ROOT=packages/conformance/fixtures/library \
SONAR_DATA_DIR=$(mktemp -d) \
SONAR_INBOX_DIR=$(mktemp -d) \
SONAR_TEST_MODE=1 \
pnpm --filter @sonar/server-effect start
```

`SONAR_TEST_MODE=1` autorise : scan synchrone sur `POST /library/scan?wait=1`, horloge injectable, providers d'acquisition remplacés par un faux provider local déterministe. **Aucun endpoint de test** n'est ajouté au contrat : le comportement testé est celui de production.

## Matrice

| Groupe | Cas | Attendu |
| --- | --- | --- |
| Contrat | `GET /openapi.json` | identique au fichier gelé (deep-equal JSON) |
| Contrat | chaque réponse | valide contre le schéma OpenAPI (ajv) |
| Auth | `/auth/status` avant setup | `setupRequired: true` |
| Auth | `POST /auth/setup` deux fois | 409 `already_setup` |
| Auth | `/auth/me` sans cookie | 401 `unauthenticated` |
| Auth | mutation sans `X-Sonar-CSRF` | 403 `csrf_missing` |
| Auth | login mauvais mot de passe | 401 `invalid_credentials` |
| Bibliothèque | scan des fixtures | 12 pistes, 3 albums, 4 artistes, total cohérent |
| Bibliothèque | pagination | `limit=5&offset=5`, `total=12`, pas de doublon |
| Bibliothèque | tri inconnu | 422 `invalid_sort` |
| Bibliothèque | piste inconnue | 404 `track_not_found`, problem+json |
| Recherche | accents (`Nuit Blanche`) | trouve sans accent (`nuit blanche`) |
| Recherche | `limit` > 200 | 422 `invalid_limit`, jamais 500 |
| Stream | `Range: bytes=0-1023` | 206, `Content-Range`, `Content-Length` = 1024 |
| Stream | `Range` invalide | 416, `Content-Range: bytes */size` |
| Stream | `If-None-Match` sur `ETag` | 304 |
| Stream | transcode `format=aac` | `Content-Type: audio/mp4`, `ETag` distinct de l'original |
| Tags | facettes | 9 facettes, types conformes |
| Tags | création tag + alias | alias résolu en écriture et en requête |
| Tags | parent substitution | `genre:rap` trouve une piste taguée `rap-fr` |
| Tags | précédence | tag piste écrase tag album pour `energie` |
| Tags | union multi | `genre` piste + album = deux valeurs effectives |
| Tags | écriture cliente `source=auto` | ignoré, forcé `manual` |
| Tags | suppression tag | assertions supprimées, pas d'orphelin |
| Tags | bulk | 3 cibles, `updated: 3`, idempotent |
| Playlists | mode manuel | ordre = positions, `mode=auto` refusé sans règle (422) |
| Playlists | mode auto | contenu = règle, exclusion retire, pin ajoute |
| Playlists | exclusion + pin | 409 `conflicting_item` |
| Playlists | freeze | mode devient `manual`, contenu identique, règle vidée |
| Playlists | position | déplacement persiste après relecture |
| Requêtes | DSL | 12 cas valides, 6 invalides avec `position` |
| Requêtes | `special:untagged` | ne renvoie que les pistes sans tag effectif |
| Acquisition | `POST` + `Idempotency-Key` | même réponse, un seul job |
| Acquisition | piste déjà possédée | `duplicate` + `trackId` existant, pas de job |
| Acquisition | provider qui échoue | `failed` + `errorCode`, état terminal, pas de retry infini |
| Scrobble | `durationPlayedMs` sous seuil | 422 `below_threshold` |
| Scrobble | seuil atteint | `Play` créé, `scrobbled=false` si service absent |
| Jobs | progression | monotone, état terminal unique |
| Erreurs | tout 4xx/5xx | `application/problem+json` + `code` stable |
| Rate limit | 429 | `Retry-After` présent |
| Tags | création + alias | alias résolu en recherche (`q=rapfrancais`) |
| Tags | parents | cycle refusé `409 parent_cycle`, substitution transitive en requête |
| Tags | précédence | assertion piste gagne sur album pour une facette scalaire |
| Tags | héritage multi | facette multi = union piste + album |
| Requête | DSL | `energie>=4` respecte la précédence, `genre:rap` substitue les parents, `bogus:1` → 422 `invalid_query` |
| Playlists | modes | manuel ordonné ; auto résolu par règle ; hybride pins d'abord |
| Playlists | conflit | pin + exclusion → `409 conflicting_item` |
| Playlists | gel | mode `manual`, règle vidée, contenu matérialisé |
| Acquisition | découverte locale | `discover/search` renvoie les entrées du manifeste ; `providers=qobuz` non configuré → 503 |
| Acquisition | demande explicite | 202 + job, état final `done`, piste importée et doublon détecté ensuite (200 `duplicate`) |
| Acquisition | idempotence | deux POST avec la même `Idempotency-Key` renvoient le même `requestId` et ne créent qu'une demande |
| Acquisition | cache éphémère | `stream/remote` sert le fichier, `cache` le liste au schéma du contrat, `DELETE` vide |
| Scrobble | seuil | sous le seuil → 422 `below_threshold`, au seuil → 201 et `Play` listé |
| Scrobble | réglages | token ListenBrainz accepté en écriture, **jamais** renvoyé ; `pendingScrobbles` ≥ 1 en mode hors-ligne |
| Scrobble | Last.fm absent | `auth/start` sans clés serveur → 503 `lastfm_not_configured` |
| Import | export YT Music | 2 résolus / 1 non résolu, playlist créée, rapport avec `unresolved[].reason` |
| Famille | création d'un membre | `POST /users` → 201 `role=member`, doublon sans casse → 409 `username_taken`, bornes du setup → 422 |
| Famille | lectures d'administration | membre : 403 sur export, jobs, imports, demandes d'acquisition et `GET /users`, sans données ; anonyme : 401 |
| Famille | isolation | le membre lit la bibliothèque et ses favoris, ne voit ni les playlists ni les vues du propriétaire, `stats.playlists` = 0 |
| Famille | réinitialisation | `PATCH /users/{id}` avec `password` révoque la session du membre ; l'ancien mot de passe échoue, le nouveau réussit |
| Famille | suppression | `DELETE /users/{id}` → 204, la session du membre répond 401 ; le propriétaire → 409 `owner_protected` |

Toute case de la matrice est un test nommé `NOM_DU_GROUPE > description` ; le rapport liste les échecs avec la requête et la réponse.

## Règles

- Un backend ne peut pas passer la conformité en désactivant des cas : les cas sont dans le repo, versionnés, et le runner refuse un filtre non déclaré.
- Un cas qui ne peut pas passer pour une raison légitime devient un amendement de contrat (commit du contrat + ADR si porte à sens unique), jamais un `skip`.
- Les tests de performance ne sont pas dans la conformité ; ils vivent dans `arena.md` et se mesurent séparément.
- La CI exécute la conformité contre les deux backends à chaque PR touchant `apps/server-*` ou `packages/contract`.
