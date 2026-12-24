# @sonar/api-client

Client HTTP typé pour le contrat sonar. Aucun framework, aucune dépendance d'UI : il sert `apps/web`, `apps/mcp` et les tests.

## Types générés depuis le contrat

`docs/spec/contract/openapi.yaml` produit deux fichiers, à ne jamais modifier à la main :

- `src/generated.ts` : un schéma Effect par schéma du contrat, qui décode les réponses ;
- `src/generated.types.d.ts` : les paramètres et le corps de chaque opération, sans code à l'exécution.

```bash
pnpm --filter @sonar/api-client generate
```

Les fichiers sont **commités** : un changement de contrat apparaît comme un diff de types, pas comme une surprise à l'exécution. `scripts/api-client-generated.test.ts` échoue quand ils ne correspondent plus au contrat.

`src/index.ts` garde les noms d'appel, le CSRF et les erreurs. Il lit ses paramètres dans `EndpointByMethod` : un filtre inconnu ou une valeur de tri hors contrat ne compile pas. `src/schemas.ts` réexporte les schémas générés et ajoute les rares formes que le contrat ne nomme pas.

## Usage

```ts
import { createClient, SonarApiError } from "@sonar/api-client";

const client = createClient({ baseUrl: "http://127.0.0.1:8080" });
await client.auth.login({ username: "owner", password: "…" });
const { items } = await client.library.tracks({ limit: 50, sort: "-addedAt" });
```

Un script passe un [jeton d'API](../../docs/api.md) au lieu de se connecter ; le client n'envoie alors ni cookie ni CSRF :

```ts
const client = createClient({ baseUrl: "https://sonar.example", token: process.env["SONAR_TOKEN"] });
```

- Cookies : `credentials: "include"` par défaut (surchargeable).
- CSRF : le token est capturé depuis `setup`/`login`/`me` et envoyé sur les mutations.
- Erreurs : `SonarApiError` expose `status`, `code`, `detail` et le `problem` brut ; le `code` est stable et testé côté serveur.
- URLs média : `client.urls.stream/download/cover/remoteStream` construisent l'URL sans requête.

## Validation

- Chaque réponse JSON est décodée avec le schéma généré avant d'arriver à l'appelant. Une réponse hors contrat est une erreur, pas une donnée.
- La conformance (`pnpm conformance`) vérifie le serveur contre le même contrat.

## Tests

- Unitaires avec un faux `fetch` : URLs, tri des paramètres, CSRF, erreurs typées, 204.
- Intégration dans `apps/server-effect` : le client parle au vrai handler (setup, bibliothèque, tags, playlists, erreur `invalid_sort`).
