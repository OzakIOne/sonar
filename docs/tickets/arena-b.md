# Tickets arène — backend B (fork Navidrome)

Statut : **abandonnés** le 2026-12-06 par [ADR-0025](../adr/0025-cloture-arene-backend-effect.md). Le fork et `scripts/arena-b-setup.sh` sont supprimés ; les lignes ci-dessous gardent la trace de ce qui a été fait avant l'abandon.

| Ticket | Statut |
| --- | --- |
| B-001 — vérifier toolchain, clone, build, démarrage | fait, puis effacé avec le fork |
| B-002 — fork + branche + timebox | fait le 2026-11-28, puis abandonné |
| B-003 — couche REST conforme au contrat | abandonné (ADR-0025) |
| B-004 — moteur de tags (facettes, alias, parents, provenance, précédence) | abandonné (ADR-0025) |
| B-005 — DSL de requête | abandonné (ADR-0025) |
| B-006 — playlists hybrides (pins, exclusions, gel) | abandonné (ADR-0025) |
| B-007 — auth cookie + CSRF, jobs, acquisition/scrobble/import | abandonné (ADR-0025) |
| B-008 — conformité + mesures d'arène | abandonné (ADR-0025) |

## B-001 — fait

- Go 1.27.3 via Nix (aucune installation globale), clone shallow de Navidrome v0.64.2 (34 Mo).
- Build `go build -tags=netgo,sqlite_fts5 .` → binaire 56 Mo (~5 min à froid), lancé avec une config pointant sur une copie des fixtures.
- `GET /ping` 200 ; `GET /rest/ping.view` répond en OpenSubsonic (`openSubsonic: true`, erreur 40 sans compte).
- UI web absente du build source (404) ; `--version` affiche `dev` sans les ldflags du Makefile.
- Script reproductible : `scripts/arena-b-setup.sh` (clone épinglé + build), dossier `.arena/` gitignoré. Le script a disparu avec le fork.

## B-002 — bloqué

Deux conditions manquantes : un remote GitHub pour porter la CI et le fork, et la réservation effective des six semaines. Démarrer sans elles produirait une comparaison bidon. L'écart fonctionnel est documenté dans `apps/server-go/README.md`.

## B-002 — livré

- Fork créé : https://github.com/OzakIOne/navidrome
- Branche `sonar-arena-b` créée depuis Navidrome v0.64.2, plan `SONAR-ARENA.md` commité et poussé.
- Timebox du **2026-11-28 au 2027-01-09** ; règlement et jalons dans `docs/spec/arena-b.md`.
- B-003 démarre par le squelette REST `/api/v1` + auth/CSRF, sans toucher à l'API Subsonic.
