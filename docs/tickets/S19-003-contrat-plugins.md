# Ticket S19-003 — Rendre à `GET /plugins` et à l'action la forme du contrat

Statut : fait. Correctif `14fd2162`. `pnpm check` vert (150 fichiers, 1143 tests, `OK contrat valide`).

## Objectif

Deux réponses de la surface plugins sortent de la forme que le contrat gelé déclare : la liste renvoie `limit: 0` quand aucun plugin n'est chargé, alors que `List.limit` a un minimum de 1, et le client envoie `input: null` alors que `PluginActionRequest.input` est un objet non nul. Le serveur doit respecter le contrat, et le client ne doit plus produire une valeur que le schéma interdit.

## Constat

- `apps/server-effect/src/http/plugin-routes.ts` : `limit: items.length` sur la liste.
- `packages/contract/src/` : le schéma `List.limit` porte `minimum: 1`.
- `packages/api-client/src/index.ts` : `input` par défaut `null` sur l'action de plugin.
- `apps/web/src/` : la page de détail d'un plugin transmet un `input` nul quand le champ est vide.
- Le serveur tolère encore `null` parce qu'il décode `Schema.optional(Schema.Unknown)`.

## Règles

- `limit` reflète la page demandée, jamais zéro : sans plugin chargé, la liste renvoie `items: []` et `limit` à la valeur demandée ou à son défaut.
- Le client omet `input` quand il n'y a rien à envoyer, au lieu d'envoyer `null`.
- Le serveur n'accepte plus `null` en lieu et place d'un objet.

## Critères d'acceptation

- Un test appelle `GET /api/v1/plugins` avec un répertoire de plugins vide et vérifie `limit >= 1`.
- Un test appelle `POST /api/v1/plugins/{id}/actions/{action}` avec `input: null` et obtient `422 invalid_body`.
- Un test du client vérifie que l'appel d'action sans champs omet `input`.
- Sans le correctif, le premier test échoue avec `limit: 0` et le second répond `200`.
- `pnpm check` vert, et `GET /openapi.json` reste identique au fichier gelé.

## Précisions de mise en œuvre

- La route de liste n'accepte aucun paramètre de page : `limit` vaut donc la taille servie, plancher à un, et non le défaut du contrat qui laisserait croire à une pagination absente.
- Le refus de `input` passe par le schéma, pas par un contrôle après décodage : `Schema.Record(Schema.String, Schema.Unknown)` couvre l'objet du contrat et rejette `null` comme un scalaire. Le code d'erreur reste `invalid_body`, mais avec le statut `422` que le contrat réserve au corps invalide.
- Le cas « action inconnue » du test existant envoyait `input: null` ; il envoie désormais un corps vide, sinon il mesurerait le refus du corps et non l'action absente.

## Commande de vérification

```bash
pnpm exec vitest run apps/server-effect/src/http/plugins.test.ts packages/api-client/src/index.test.ts
```

## Hors périmètre

- Une vraie pagination de la liste des plugins.
- La forme des autres réponses de la surface plugins.
