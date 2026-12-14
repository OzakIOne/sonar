# Ticket S9-005 — Terminer le profil anti-slop

Statut : fait. Le 14 décembre 2026, les trois règles sont actives en `error` dans `.oxlintrc.json` après migration de 88 comparaisons `typeof`, 109 déclarations à trois paramètres ou plus et 268 `unknown` (comptes mesurés hors tests sur `apps`, `packages` et `plugins`), puis de 4 `unknown` dans le code fusionné ensuite (suivi d'artistes, dossiers de playlists, `cli/rollback.ts`). Seuls les fichiers de test sont exclus. Restent permis, et vérifiés par la règle : un `unknown` argument direct d'un type `Schema.*` et un paramètre `unknown` que la fonction décode par un appel `Schema.*`. Le JSON parcouru librement est typé `Schema.Json` ; le contrat de plugin, sans dépendance, porte la même forme sous le nom `PluginJson`. `packages/api-client/src/generated.ts` reste du code généré exclu par `ignorePatterns`, désormais repris dans `.oxlintrc.check.json`. `packages/conformance` déclare `effect` 4.2.0, la version déjà utilisée par le dépôt, pour décoder ses réponses avec Schema. `pnpm check` et `pnpm conformance` (55 contrôles sur 55) passent.

## Objectif

Écrire et activer les trois règles `anti-slop` qui restent hors porte faute de
code conforme, après migration des sites existants. Le profil est décrit dans
[tools/oxlint/README.md](../../tools/oxlint/README.md).

## Violations actuelles

| Règle à écrire | Occurrences | Où |
| --- | --- | --- |
| `no-runtime-typeof` | 81 comparaisons `typeof x ===` / `!==` | `apps/server-effect`, `apps/web` |
| `no-unknown-annotation` | 241 annotations `unknown` | surtout `packages/api-client/src` (151) et les frontières d'entrée |
| `no-object-parameters` | 91 déclarations à trois paramètres ou plus | `repositories/tags.ts`, `effect-pages/settings-family.ts`, `i18n/src/index.ts` |

## Hors périmètre

- `value widening` : aucun motif fautif arrêté, à instruire avant d'écrire une règle.
- Les règles déjà actives (`no-double-assertion`, `no-any-dictionary`, `no-module-mock`, `no-reflection`, `no-service-constructor`).

## Dépendances

- `tools/oxlint/anti-slop/index.mjs`
- `.oxlintrc.json`
- `scripts/anti-slop.test.ts`

## Critères d'acceptation

1. Chaque règle livrée avec un cas valide et un cas invalide dans `scripts/anti-slop.test.ts`.
2. Chaque règle activée en `error` dans `.oxlintrc.json`, sans exclusion de fichier autre que les tests quand la règle n'a pas de sens en test.
3. `pnpm lint` retourne 0 erreur et 0 warning.
4. Les annotations `unknown` conservées sont des frontières d'entrée décodées par Schema, pas des canaux d'erreur.

## Commande de vérification

```bash
pnpm lint && pnpm test scripts/anti-slop.test.ts && pnpm check
```
