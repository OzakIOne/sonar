# ADR-0013 — Client Effect UI

Statut : accepté (2026-11-29). Remplace l’ADR-0004.

## Contexte

Les règles de playlist et la recherche combinent plusieurs états et appels concurrents. Le client Solid n’explicite pas l’ordre d’application des réponses. Effect UI fournit des transitions testables, des commandes et un rendu DOM dans un même runtime, mais reste en préversion.

## Décision

Migrer le frontend vers Effect UI. Épingler le snapshot `df04560` de `@effect/ui` et partager la version `4.1.7` d’Effect déjà utilisée dans le dépôt. Conserver le contrat OpenAPI et `@sonar/api-client` : aucun service du backend Effect n’entre dans le client web. Le lecteur conserve `<audio>`, MediaSession et les caches hors ligne.

Compiler un client statique avec Vite et servir son document d’entrée depuis Caddy aux URL de navigation. L’ancien SSR ne préchargeait pas les données. Le navigateur garde la session et le lecteur pendant la navigation ; le proxy public continue de servir l’API à la même origine. Un service worker précache les artefacts du build, pas les réponses API.

## Conséquences

Les composants utilisent le renderer d’Effect UI. Le document HTML ne contient plus le shell rendu côté serveur ; les écrans s’affichent après le démarrage JavaScript. La préversion impose des mises à jour explicites du snapshot. La vérification couvre les URL existantes, les parcours navigateur et le démarrage PWA hors ligne sur un build de production.
