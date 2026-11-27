# @sonar/api-client

Client HTTP typé pour le contrat sonar. Aucun framework, aucune dépendance d'UI : il sert le futur client TanStack Start/Solid et les tests.

## Types générés depuis le contrat

`src/generated.ts` est produit depuis `docs/spec/contract/openapi.yaml` :

```bash
pnpm --filter @sonar/api-client generate
```

Le fichier est **commité** : un changement de contrat apparaît comme un diff de types, pas comme une surprise à l'exécution. La génération passe par `pnpm dlx` avec **TypeScript 5** parce que `openapi-typescript@7` utilise l'API `ts.factory`, absente du TypeScript 7 natif. C'est une contrainte de l'outil de génération, pas du code livré.

## Usage

```ts
import { createClient, SonarApiError } from "@sonar/api-client";

const client = createClient({ baseUrl: "http://127.0.0.1:8080" });
await client.auth.login({ username: "owner", password: "…" });
const { items } = await client.library.tracks({ limit: 50, sort: "-addedAt" });
```

- Cookies : `credentials: "same-origin"` par défaut (surchargeable).
- CSRF : le token est capturé depuis `setup`/`login`/`me` et envoyé sur les mutations.
- Erreurs : `SonarApiError` expose `status`, `code`, `detail` et le `problem` brut ; le `code` est stable et testé côté serveur.
- URLs média : `client.urls.stream/download/cover/remoteStream` construisent l'URL sans requête.

## Validation

- Le client valide ce dont il **dépend pour décider** : enveloppes de liste, `problem+json`, tokens CSRF.
- La validation complète des payloads contre le schéma OpenAPI est le travail de la **conformance serveur** (ajv), pas du bundle client. Choix documenté pour ne pas embarquer 100 Ko de validateur dans la PWA.

## Tests

- Unitaires avec un faux `fetch` : URLs, tri des paramètres, CSRF, erreurs typées, 204.
- Intégration dans `apps/server-effect` : le client parle au vrai handler (setup, bibliothèque, tags, playlists, erreur `invalid_sort`).
