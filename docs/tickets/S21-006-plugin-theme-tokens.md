# Ticket S21-006 — Les thèmes de plugin recolorent l'interface yumcss

Statut : fait. Prouvé par [`code-conventions.test.ts`](../../scripts/code-conventions.test.ts), [`theme.test.ts`](../../apps/web/src/lib/theme.test.ts) et [`browser-smoke.spec.ts`](../../apps/web/e2e/browser-smoke.spec.ts).

## Contexte

Un thème de plugin déclare des jetons CSS publics (`--surface-0`, `--surface-2`, `--accent`, `--fg`…). [`buildPluginThemeCss`](../../apps/web/src/lib/theme.ts) les écrit dans `:root[data-theme="<id>"]`. Depuis la migration [S21-005](S21-005-sigil-migration.md), les classes générées par `css()` lisent des variables hachées par yumcss : ces noms publics ne sont plus lus que par `--accent` et `--border`, déclarés dans `preset.cssVariables` de [`design.ts`](../../apps/web/src/design.ts). Un thème de plugin change donc l'aperçu dans les réglages, mais presque rien à l'écran.

## Objectif

Chaque jeton public documenté pour les plugins recolore toutes les surfaces, textes et accents de l'interface, quel que soit le thème intégré actif en dessous.

## Approche recommandée

Exposer un nom public stable par couleur sémantique : la valeur de base de chaque jeton sémantique de `design.ts` devient `var(--<nom-public>, <valeur de la palette>)`. Un plugin qui ne déclare pas un jeton garde la valeur du thème intégré. La liste des noms publics est dérivée des jetons sémantiques, et non recopiée à la main dans `theme.ts`.

L'autre option, traduire les noms publics vers les variables hachées dans `buildPluginThemeCss`, lie le contrat des plugins aux noms internes de yumcss. Elle est écartée.

## Hors périmètre

- Le format des thèmes de plugin dans le contrat OpenAPI.
- Les sept thèmes intégrés, qui restent des conditions yumcss.

## Critères d'acceptation

1. Un thème de plugin qui déclare `--surface-0`, `--fg` et `--accent` change le fond de `body`, la couleur du texte et celle d'un bouton actif. Un test navigateur dans `apps/web/e2e/` le vérifie avec `getComputedStyle`.
2. Un jeton absent du thème de plugin retombe sur la valeur du thème intégré.
3. [`scripts/code-conventions.test.ts`](../../scripts/code-conventions.test.ts) échoue si un jeton public accepté par `theme.ts` n'est lu par aucune règle générée.

## Commande de vérification

```bash
pnpm check && pnpm e2e
```
