# Utiliser l'API de Sonar

Tout ce que montre l'interface web passe par une API HTTP décrite par un contrat OpenAPI 3.1. Un script ou une autre application peut s'en servir.

- `https://<votre-serveur>/api/docs` : toutes les opérations, lisibles dans un navigateur.
- `https://<votre-serveur>/openapi.json` : le même contrat, pour un outil.

Les exemples utilisent `https://sonar.example`.

## Créer un jeton

Réglages → Compte → Jetons d'API. Choisissez un nom, une portée et une durée, puis copiez la valeur : elle n'est affichée qu'une fois. Gardez-la hors de votre code, par exemple dans une variable d'environnement.

| Portée | Permet |
| --- | --- |
| `read` | lire la bibliothèque, les tags, les playlists, les vues et les écoutes ; écouter et télécharger |
| `write` | la même chose, et modifier tags, playlists, vues, notes, favoris et suivis ; enregistrer une écoute |
| `full` | tout ce que fait votre compte : réglages, jetons, salons, transfert d'écoute et, pour le propriétaire, comptes, scan, acquisitions, plugins, fédération, export |

Un jeton agit comme son compte, jamais plus. Un jeton `full` vaut votre compte entier : préférez `read` ou `write` quand ils suffisent, et changez votre mot de passe s'il fuit, ce qui révoque tous vos jetons. `/api/docs` indique la portée que chaque opération demande. Règles complètes : [S32](spec/features/S32-jetons-api.md).

- Créer un jeton `full` depuis les réglages demande votre mot de passe.
- « Réseaux autorisés » limite un jeton à des adresses ou des CIDR (`192.168.1.0/24`). Ailleurs, il reçoit `403 address_not_allowed`.
- Un jeton créé par un jeton `full` est son enfant : il n'expire pas après lui, reste dans ses réseaux et disparaît avec lui.
- Réglages → Compte montre le journal de sécurité et prévient d'un jeton créé, vu ou refusé à une nouvelle adresse, ou qui expire sous 7 jours.

Règles : [S36](spec/features/S36-securite-des-jetons.md).

Vingt jetons faux différents depuis une adresse en 15 minutes bloquent tout `Authorization: Bearer` depuis cette adresse (`429 rate_limited` avec `Retry-After`). Une session seule n'est jamais bloquée. Derrière un proxy absent de `SONAR_TRUSTED_PROXIES`, tous les clients partagent la même adresse : le blocage et les réseaux autorisés s'appliquent à tous ensemble.

## Avec curl

```bash
curl -H "Authorization: Bearer $SONAR_TOKEN" \
  "https://sonar.example/api/v1/tracks?limit=50&sort=-addedAt"

curl -H "Authorization: Bearer $SONAR_TOKEN" -H "Content-Type: application/json" \
  -d '{"name":"Matin","mode":"manual"}' \
  "https://sonar.example/api/v1/playlists"
```

## En TypeScript

Dans ce dépôt, `@sonar/api-client` valide chaque réponse :

```ts
import { createClient } from "@sonar/api-client";

const sonar = createClient({
  baseUrl: "https://sonar.example",
  token: process.env["SONAR_TOKEN"],
});
const { items } = await sonar.library.tracks({ limit: 50, sort: "-addedAt" });
```

Ce paquet n'est pas publié sur npm. Ailleurs, générez un client depuis le contrat de votre serveur, par exemple avec [typed-openapi](https://github.com/astahmer/typed-openapi) :

```bash
curl -o sonar.json https://sonar.example/openapi.json
npx typed-openapi sonar.json -o sonar.ts
```

Tout générateur compatible OpenAPI 3.1 convient, quel que soit le langage.

## Conventions

- **Listes** : `{items, total, limit, offset}`. `limit` vaut 50 par défaut, 200 au plus. Avancez `offset` jusqu'à `total`.
- **Tri** : `sort=champ` croissant, `sort=-champ` décroissant.
- **Durées** en millisecondes, **dates** en UTC, **identifiants** opaques.
- **Audio** : `/api/v1/stream/{trackId}` accepte `Range`.
- **Compatibilité** : une version mineure ajoute des champs ; ignorez ceux que vous ne connaissez pas.

## Erreurs

Une erreur est un `application/problem+json`. Fiez-vous à `code`, stable, plutôt qu'à `detail`.

| Statut | `code` | Cause |
| --- | --- | --- |
| 401 | `invalid_api_token` | jeton inconnu, expiré ou révoqué |
| 401 | `unauthenticated` | jeton absent, ou `SONAR_API_TOKEN` avant la création du compte |
| 403 | `insufficient_scope` | portée du jeton trop faible |
| 403 | `address_not_allowed` | adresse hors des réseaux autorisés du jeton |
| 403 | `forbidden` | action réservée au propriétaire |
| 422 | `invalid_body`, `invalid_limit`, `invalid_sort`… | requête refusée |
| 429 | `rate_limited` | attendez la durée de `Retry-After` |

## Depuis une page web d'un autre domaine

Ajoutez son origine à `SONAR_ALLOWED_ORIGINS` sur le serveur (plusieurs origines séparées par des virgules). Une balise `<audio>` ne sait pas envoyer de jeton : chargez le flux avec `fetch`. Un jeton placé dans une page est lisible par tous ses visiteurs.

## Autres accès

- Un lecteur Subsonic (Symfonium, Feishin…) utilise le mot de passe Subsonic, pas un jeton d'API.
- `SONAR_API_TOKEN` est une clé du serveur, réglée par une variable d'environnement. Elle agit comme le propriétaire sur toute l'API, sans expirer, et sert par exemple au [scan de Lidarr](lidarr.md). Elle se change en redémarrant le serveur. `SONAR_API_TOKEN_SCOPE` (`read`, `write` ou `full`, défaut `full`) fixe son plafond. Le propriétaire peut la réduire ou la couper dans Réglages → Compte → Clé du serveur, ou par `GET` et `PUT /api/v1/settings/server-key` : la requête suivante en tient compte et répond `401 invalid_api_token` si elle est coupée. Un jeton personnel se révoque, lui, depuis les réglages.
