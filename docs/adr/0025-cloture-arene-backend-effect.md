# ADR-0025 — Clôture de l'arène en faveur du backend Effect

Statut : accepté (2026-12-06). Remplace [ADR-0003](0003-navidrome-fork.md) et clôt [ADR-0010](0010-arena.md).

## Contexte

L'arène ([ADR-0010](0010-arena.md)) opposait un backend TypeScript/Effect (`apps/server-effect`) à un fork de Navidrome en Go (`apps/server-go`) derrière le même contrat HTTP.

`apps/server-effect` couvre désormais 100 % du contrat gelé (`55/55` contrôles de conformité), l'API OpenSubsonic, les comptes famille, les salons et fusions sociales, le mix hebdomadaire, le récapitulatif annuel, Lidarr, les plugins et le multi-serveur. Ses mesures sur 10 000 pistes ([arena.md](../spec/arena.md)) battent toutes les cibles fixées : premier octet audio à 3,3 ms (cible < 300 ms), latence API p95 à 15,8 ms (cible < 50 ms), scan à froid en 8,5 s (cible < 60 s).

Porter l'ensemble de ce périmètre dans un fork de Navidrome représente un coût élevé pour zéro fonctionnalité supplémentaire côté utilisateur.

## Décision

Clore l'arène en faveur de `apps/server-effect` comme unique backend maintenu. Abandonner le fork Navidrome en Go et supprimer `apps/server-go` ainsi que `scripts/arena-b-setup.sh`.

Le principe **contrat d'abord** (`docs/spec/contract/openapi.yaml` + suite de conformité HTTP `pnpm conformance`) reste en vigueur.

## Conséquences

- Un seul backend à développer, tester et déployer (`apps/server-effect`).
- `AGENTS.md`, `README.md`, `docs/handoff.md` et la CI reflètent l'architecture réelle au lieu d'un second backend inexistant.
- Le découplage client/serveur par le contrat OpenAPI et la suite de conformité est conservé ; si un autre backend devait exister un jour, il resterait vérifiable par `SONAR_BASE_URL=<url> pnpm conformance`.
