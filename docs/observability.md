# Observabilité

Le serveur Effect expose trois signaux : logs structurés, métriques et traces. Tout est désactivé par défaut sauf les logs d'accès.

## Logs

`SONAR_LOG_FORMAT=json` installe `Logger.consoleJson` ; `pretty` garde le format lisible. Chaque requête HTTP produit une ligne `http.request` avec :

- `requestId` (repris de `x-request-id` ou généré en UUIDv7) ;
- `method`, `path`, `status`, `durationMs` ;
- `fiberId` et `spans` ajoutés par Effect.

La réponse renvoie toujours `x-request-id`, ce qui permet de corréler un incident client avec les logs, les traces et les métriques.

## Métriques

| Nom | Type | Attributs |
| --- | --- | --- |
| `sonar_http_requests` | counter | `method`, `status` |
| `sonar_http_request_duration_ms` | histogram | — |
| `sonar_library_scans` | counter | — |
| `sonar_library_scan_duration_ms` | histogram | — |
| `sonar_scrobble_deliveries` | counter | — |

## Traces

Spans créés :

- `http.request` pour chaque requête, avec `http.method`, `http.route`, `http.request_id` ;
- `library.scan` autour d'un scan ;
- `acquisition.run` autour d'une acquisition ;
- `scrobble.deliver` autour de la livraison Last.fm/ListenBrainz.

Les workers détachés héritent du span parent quand ils sont lancés depuis une requête ; les jobs longs gardent le `requestId` dans leurs logs.

## Export OTLP

En local hors compose :

```bash
SONAR_OTLP_ENDPOINT=http://127.0.0.1:4318
```

Avec le compose fourni, le collecteur **Grafana otel-lgtm** est optionnel sous le profil `observability` :

```bash
SONAR_OTLP_ENDPOINT=http://otlp:4318 docker compose --profile observability up -d
```

Grafana répond alors sur `http://127.0.0.1:3001`, OTLP HTTP sur `http://127.0.0.1:4318`, et le volume `otel-data` conserve les signaux. Sans ce profil ni `SONAR_OTLP_ENDPOINT`, le serveur n'ouvre aucune connexion OTLP. Identifiants Grafana par défaut de l'image : `admin` / `admin` (à changer pour un usage partagé).

`@effect/opentelemetry` exporte les trois signaux vers `/v1/traces`, `/v1/metrics` et `/v1/logs` (HTTP JSON). Sans endpoint, aucune connexion réseau n'est ouverte. Un collecteur OpenTelemetry, Grafana Alloy ou un backend compatible OTLP peut consommer ces signaux.

## Échantillonnage (`@slayers/tail-sampling`)

L'export OTLP est enveloppé dans `TailSampling.layer` (voir [ADR-0038](adr/0038-slayers-observabilite-et-politiques.md)). Par défaut (`EFFECT_SAMPLE_RATE=1`), toutes les traces partent. En abaissant le taux (par exemple `EFFECT_SAMPLE_RATE=0.05`), les traces en échec, les réponses 5xx, les logs `Error`/`Fatal`, les traces dépassant `EFFECT_SAMPLE_SLOW` (défaut `1 second`) et celles marquées `TailSampling.keep` restent exportées en entier ; `/health` et `/version` portent `TailSampling.drop` pour ne pas être retenues par hasard.

## Débogage local (`@slayers/effect-debug`)

En développement, `SONAR_DEBUG=true` active `DebugLayer` et `ServiceMap.observe` sans lancer Grafana :

- arbres de spans colorés dans le terminal ;
- tableau de bord local sur `http://127.0.0.1:4242` (`EFFECT_DEBUG_PORT`) ;
- serveur MCP d'observabilité sur `http://127.0.0.1:4242/mcp`.

Son logger coloré remplace celui de `SONAR_LOG_FORMAT`, ignoré tant que `SONAR_DEBUG=true` : pas de logs JSON en mode débogage.

Désactivé par défaut (`false`) ; à ne pas activer en production.

## Limites

- Pas de Prometheus `/metrics` : l'export OTLP est le chemin supporté.
- Les hooks de plugin et les erreurs de plugin sont loggés avec le `requestId` ambiant mais n'ont pas encore de span dédié.
- Les métriques sont exportées toutes les 15 secondes ; en cas d'arrêt brutal, les dernières valeurs peuvent être perdues.
