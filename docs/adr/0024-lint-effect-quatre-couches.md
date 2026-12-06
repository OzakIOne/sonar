# ADR-0024 — Quatre couches de lint pour le code Effect, versions épinglées

Statut : accepté (2026-12-06)

## Contexte

`pnpm check` et la CI exécutaient déjà trois couches avant ce lot : les règles Oxlint de base (`pnpm lint`), le profil sémantique `effect-antislop` vendu sous `tools/oxlint/` (`pnpm lint:effect`) et les règles structurelles ast-grep avec leurs fixtures (`pnpm lint:effect:ast`, `pnpm test:effect:ast`). Deux manques restaient. Effect publie ses règles typées dans `@effect/tsgo` (et `@effect/eslint-plugin` pour ESLint) : aucune n'était branchée. Et les règles anti-slop que le profil réclame en plus des assertions — dictionnaires `any`, doubles assertions, mocks de module, réflexion, construction de service — n'étaient chargées par aucune configuration exécutée par la porte.

Trois contraintes ont dicté les choix. Une règle écrite sans mesure préalable sur le code existant casse la porte ou se fait désactiver. `@effect/tsgo` refuse de démarrer si la version d'Oxlint installée sort de sa fenêtre de support (1.93.0 à 1.95.0 pour 0.74.2), donc les deux versions montent ensemble. pnpm interdit d'écrire dans le store, or `effect-tsgo patch` réécrit `node_modules` : il faut la variante `effect-tsgo oxlint`, qui n'écrit rien.

## Décision

1. **Quatre couches, une commande chacune.** Structurel = ast-grep (`tools/ast-grep/rules/`), sémantique = plugin Oxlint `effect-antislop.mjs`, typé = presets `@effect/tsgo` (`tools/oxlint/effect-tsgo.json`), anti-slop = plugin Oxlint local (`tools/oxlint/anti-slop/index.mjs`). `pnpm check` et la CI exécutent les quatre.
2. **Versions épinglées dans le dépôt.** `@ast-grep/cli` (`0.51.3`) et `@effect/tsgo` (`0.74.2`) sont des `devDependencies` de la racine : la même version tourne en local, en CI et dans les fixtures. `minimumReleaseAgeExclude` liste les huit paquets `@effect/tsgo*@0.74.2` pour que la quarantaine des versions récentes ne retarde pas l'installation.
3. **Oxlint descend à 1.95.0 tant que `@effect/tsgo` est en 0.74.2.** Le dépôt suivait `^1.96.0`. `effect-tsgo oxlint` remplace le binaire natif au chargement, sans écrire dans le store pnpm.
4. **Anti-slop vit dans `.oxlintrc.json`, pas dans un script séparé.** Il tourne donc dans `pnpm lint`, sur tous les paquets, y compris ceux qui n'utilisent pas Effect. Chaque règle a un cas valide et un cas invalide dans `scripts/anti-slop.test.ts`.
5. **Une règle qui échoue sur du code existant se mesure avant d'être activée.** Cinq règles `effecttsgo` sont désactivées. Trois trouvent un vrai défaut dans le code et partent en ticket avec leur nombre d'occurrences ([S9-004](../tickets/S9-004-effect-tsgo-regles-desactivees.md)) ; deux signalent les annotations `@stability` d'Effect, pas le code du dépôt. Trois règles anti-slop restent à écrire et attendent dans [S9-005](../tickets/S9-005-antislop-regles-restantes.md).
6. **Les fixtures font partie de la porte.** `pnpm test:effect:ast`, `scripts/effect-antislop.test.ts` et `scripts/anti-slop.test.ts` prouvent que chaque règle attrape son cas invalide et laisse passer son cas valide.

## Conséquences

- Une règle désactivée reste visible : son ticket porte le nombre d'occurrences à corriger, pas une intention vague.
- Monter Oxlint devient une opération couplée : la version doit rester dans la fenêtre de `@effect/tsgo`, sinon `pnpm lint:effect:tsgo` refuse de démarrer. C'est bruyant et voulu.
- Le paquet de plateforme d'`@effect/tsgo` occupe environ 260 Mo une fois installé (mesuré sur macOS arm64). Il n'entre que dans les postes de développement et la CI ; aucune dépendance de production ne change.
- Le profil `effect-native` (style, 5809 occurrences) reste consultatif via `pnpm lint:effect:tsgo:style`.
- Réversible : retirer une couche revient à supprimer sa commande de `pnpm check` et de `.github/workflows/ci.yml`.
