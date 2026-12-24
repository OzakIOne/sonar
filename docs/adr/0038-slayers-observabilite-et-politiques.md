# ADR-0038. Adopter `@slayers/effect-debug`, `@slayers/tail-sampling` et `@slayers/policy`

Statut : accepté le 25 décembre 2026.

## Contexte

Sonar utilise Effect 4 (`4.2.1`) sur `apps/server-effect`. Trois manques subsistaient :

1. **Débogage local** : inspecter les spans et logs en développement imposait soit le texte plat `Logger.consolePretty`, soit la pile lourde `grafana/otel-lgtm`.
2. **Échantillonnage OTLP** : `docs/observability.md` signalait l'absence d'échantillonnage configurable sur l'export OTLP.
3. **Politiques d'autorisation tracées** : les gardes HTTP de `apps/server-effect/src/http/guards.ts` et `federation-guard.ts` vérifiaient correctement les droits mais n'émettaient aucun span de décision et ne garantissaient pas mécaniquement que chaque nouvelle route déclare sa politique.

## Décision

Vendoring des trois paquets MIT de [`neolectron/slayers`](https://github.com/neolectron/slayers) dans `vendor/slayers/` (même convention que `vendor/sigil/`, aucun paquet n'étant encore publié sur npm) :

- **`@slayers/effect-debug`** : activé uniquement à la demande via `SONAR_DEBUG=true` (désactivé par défaut). Fournit les arbres de spans dans le terminal, le tableau de bord local (`:4242`) et le serveur MCP d'observabilité. `subsonicRedactionLayer` reste en amont pour ne jamais exposer les identifiants Subsonic dans les spans.
- **`@slayers/tail-sampling`** : installé au-dessus de `Otlp.layer` dans `telemetryLayer`. À `EFFECT_SAMPLE_RATE=1` (défaut), toutes les traces passent ; à un taux plus bas, erreurs, 5xx, logs `Error`/`Fatal`, traces lentes et traces marquées restent conservées en entier. `/health` et `/version` sont marquées `TailSampling.drop` pour ne pas consommer le quota d'échantillonnage par hasard.
- **`@slayers/policy`** : introduit un module `apps/server-effect/src/auth/access.ts` (`Access`, acteurs typés, `SonarPolicy`, `Policy.Required`) sous-jacent aux gardes HTTP existantes (`guards.ts` et `federation-guard.ts`), complété par un test de couverture mécanique de toutes les routes enregistrées dans `apps/server-effect/src/http/*-routes.ts`.

`@slayers/effect-kysely` est écarté : Sonar conserve `@effect/sql-sqlite-node` en SQL direct.

## Conséquences

- Aucun changement de contrat HTTP (`openapi.yaml`), des codes d'erreur (`401`/`403`) ni du comportement en production par défaut.
- Les trois paquets sont embarqués dans l'image Docker serveur via `vendor/slayers/`.
- Une nouvelle route ajoutée sans garde ni déclaration publique explicite fait échouer `pnpm check`.
