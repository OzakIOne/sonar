# ADR-0019 — Machines d'état explicites (`@typeonce/effect-machine`)

Statut : accepté et amendé le 6 décembre 2026 (choix humain : `@typeonce/effect-machine@0.48.0` retenu face à `xstate@6` beta + `@xstate/effect` pour garder un seul runtime Effect Schema-first). Porte à sens unique partielle : première dépendance pré-1.0 dans le client et le serveur.

## Contexte

Quatre flux du projet portent un graphe d'états qui n'existe nulle part dans le code :

| Flux | Emplacement | Ce qui manque |
| --- | --- | --- |
| Transfert d'écoute | `apps/web/src/lib/handoff.ts` | `HandoffPhase` à cinq valeurs, quatorze écritures de `phase:` dispersées, aucune transition refusée |
| Cycle d'acquisition | `apps/server-effect/src/repositories/acquisitions.ts` | `status` à sept valeurs mis à jour par un `UPDATE ... COALESCE` sans garde : `done` peut redevenir `downloading` |
| Lecture et préchargement | `apps/web/src/lib/player.ts` | `PlaybackStatus` plus les compteurs de génération, la double platine et la fenêtre de préchargement |
| Bascule hors-ligne | spec P8, ticket S16-002 | époques de connectivité, boucle, bannière, reprise |

La contrainte SQL `CHECK (status IN (...))` limite les **valeurs**, jamais les **passages**. À côté, Effect fournit ce qu'une machine attend d'un hôte : `Clock`, `Scope`, interruption, `Layer`, `Schema`. Il ne fournit pas de graphe.

`@typeonce/effect-machine` comble exactement cet écart sans introduire de second runtime. Relevé au registre le 2026-12-06 : `@typeonce/effect-machine@0.48.0`, zéro dépendance runtime, pair `effect ^4.0.0`, exports `.`, `./testing`, `./reactivity`, `./cluster`. API publiée : `Machine.state`, `Machine.events`, `Machine.make`, `Machine.plan`, `Machine.can`, `Machine.isFinal`, `LocalMachine.start`, `LocalMachine.resume`. Les états et événements sont des Effect Schemas natifs, les minuteurs passent par le `Clock` d'Effect (`TestClock` en test), et le `Scope` possède la durée de vie de la machine (`LocalMachine.start` interrompt les invocations et rejette tout `send` ultérieur avec `StoppedError`).

Le risque est nommé d'avance : `0.48.0` est une dépendance pré-1.0 maintenue par TypeOnce et l'API peut évoluer avant `1.0`.

## Décision

1. **Une machine seulement quand le graphe est le sujet.** Critère : au moins deux des traits suivants — minuteurs, annulation, régions parallèles, effets à ressources propres, protocole multi-étapes. Un booléen, un chargement ou un écran à trois états restent un `Ref` ou un champ de `Model`.
2. **Injection bornée.** Chaque machine remplace l'intérieur d'un module sans changer son API publique : `handoff.ts` garde ses fonctions exportées, `repositories/acquisitions.ts` garde ses signatures, `player.ts` garde la sienne. Un appelant ne sait pas qu'une machine est là.
3. **Le serveur gagne ses gardes.** La machine possède le cycle d'acquisition et remplace le `COALESCE` non gardé. La contrainte SQL reste, mais elle devient la seconde barrière au lieu de la seule.
4. **Un seul runtime d'état par écran.** Effect UI garde `Model`, requêtes et commandes. Une machine cliente vit dans `lib/`, publie son état via les `Atom` existants du module, et n'est jamais instanciée dans un composant de page.
5. **Version exacte, sans caret.** `@typeonce/effect-machine@0.48.0` est épinglé sans `^` ni `~`. Toute montée de version est un commit dédié qui repasse les tests des machines concernées.
6. **Porte de sortie écrite d'avance.** Si la bibliothèque casse la CI deux fois sur la même cause, ou si `@typeonce/effect-machine` est abandonné, les machines repassent en table de transitions. Les tests écrits contre le comportement public — et non contre les snapshots internes — survivent à ce retour.

## Conséquences

- Le client porte deux runtimes d'état. Le point 4 le borne, il ne le supprime pas : toute revue regarde si une machine a été posée là où un champ de `Model` suffisait.
- Le bundle client grossit de `xstate` et `@xstate/effect`. Le delta est mesuré par S17-001, cité, et devient un chiffre de référence plutôt qu'une impression.
- Les délais deviennent déterministes. L'échéance d'une offre de transfert, le seuil de trois secondes sans octet et le réessai d'acquisition se testent au `TestClock`, sans attente réelle.
- `@xstate/effect` déclare `@oxlint/plugins` en pair alors que le dépôt utilise oxlint 1.95.0 avec ses propres règles (`tools/oxlint/effect-antislop.json`). La cohabitation est vérifiée par S17-001 ; en cas d'incompatibilité, les règles amont ne sont pas activées et le motif est consigné.
- Le vocabulaire amont entre dans le code des modules machines. Le glossaire garde trois termes seulement : `state machine`, `actor`, `actor host`.
- Aucun changement de contrat : `/api/v1/*` et `openapi.yaml` ne bougent pas, la conformité reste le juge du cycle d'acquisition observable.

## Alternatives écartées

- **Table de transitions maison et `Ref`.** Zéro dépendance, et c'est le bon outil pour un cycle linéaire comme l'acquisition. Elle ne donne ni annulation à ressource, ni minuteurs au `TestClock`, ni observers. Réévaluée machine par machine, elle reste la porte de sortie du point 6.
- **XState v6 beta + `@xstate/effect`.** Standard Statecharts complet, mais introduit un second runtime (`xstate` + pont Effect) et un coût de bundle client plus élevé, sans être Schema-first par défaut. Écarté par décision utilisateur du 6 décembre 2026 au profit de `@typeonce/effect-machine`.
- **Ne rien faire.** Coût actuel : quatre graphes non testés, dont un où une transition interdite n'est empêchée par rien.
