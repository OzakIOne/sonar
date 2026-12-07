# Ticket S18-002 — Refermer la porte de lint sur `plugins/`

Statut : fait. Correctif `2bc8a974`. Revérifié le 7 décembre 2026 sur le code en place par trois relecteurs indépendants : `pnpm check` vert (148 fichiers, 1127 tests) et `pnpm conformance` à 55/55.

## Objectif

Le commit `23aa865` a ajouté dans `.oxlintrc.json` un override `plugins/**` qui éteint cinq règles, et aucun des trois scripts `lint:effect*` ne couvrait `plugins/`. Conséquence : `pnpm check` était vert sur les quelque sept mille lignes du portage alors que les règles écrites du dépôt ne s'y appliquaient pas. Ce ticket rétablit la porte, après mesure.

## Violations mesurées

Mesure faite avec l'override retiré avant correction du code :

| Règle | Occurrences | Après |
| --- | --- | --- |
| `unicorn/no-useless-fallback-in-spread` | 3 | 0 |
| `typescript/no-non-null-assertion` | 0 | 0 |
| `typescript/no-unsafe-type-assertion` | 0 | 0 |
| `typescript/no-unnecessary-type-assertion` | 0 | 0 |
| `anti-slop/no-double-assertion` | 0 | 0 |
| `typescript/switch-exhaustiveness-check` | 0 | 0 |

Les trois occurrences étaient des `...(valeur ?? {})`, un repli vide inutile dans un spread. Les couches Effect ne trouvaient rien de plus : `lint:effect`, `lint:effect:tsgo` et `lint:effect:ast` étaient déjà à zéro sur `plugins/streamrip/src` une fois branchés.

## Décision

- L'override `plugins/**` est supprimé : plus aucune règle n'est éteinte par chemin.
- Les quatre scripts `lint:effect`, `lint:effect:ast`, `lint:effect:tsgo` et `lint:effect:tsgo:style` couvrent `plugins/streamrip/src`.
- La liste de périmètre de `tools/oxlint/README.md` mentionne `plugins/streamrip/src`, avec `plugins/streamrip/plugin.ts` comme frontière extérieure.

## Hors périmètre

Les règles encore désactivées globalement dans `tools/oxlint/effect-tsgo.json` restent traitées par [S9-004](S9-004-effect-tsgo-regles-desactivees.md) ; ce ticket ne touche qu'à la portée par chemin.

## Dépendances

Aucune. Le code du plugin doit être propre avant que la porte se referme, ce que fait [S18-001](S18-001-streamrip-correctifs-audit.md) ; l'ordre des deux commits suit cette dépendance.

## Critères d'acceptation

1. `.oxlintrc.json` ne contient plus d'override visant `plugins/**`.
2. `pnpm exec oxlint --type-check --type-aware --deny-warnings plugins/` retourne 0 warning et 0 erreur.
3. `pnpm lint:effect`, `pnpm lint:effect:tsgo` et `pnpm lint:effect:ast` inspectent `plugins/streamrip/src` et retournent 0.
4. `pnpm check` vert.

## Commande de vérification

```bash
pnpm exec oxlint --type-check --type-aware --deny-warnings plugins/ && pnpm check
```
