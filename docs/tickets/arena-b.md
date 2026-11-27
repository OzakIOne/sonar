# Tickets arène — backend B (fork Navidrome)

| Ticket | Statut |
| --- | --- |
| B-001 — vérifier toolchain, clone, build, démarrage | fait |
| B-002 — remote GitHub + démarrage du timebox | bloqué : remote absent, décision humaine |
| B-003 — couche REST conforme au contrat | après B-002 |
| B-004 — moteur de tags (facettes, alias, parents, provenance, précédence) | après B-002 |
| B-005 — DSL de requête | après B-002 |
| B-006 — playlists hybrides (pins, exclusions, gel) | après B-002 |
| B-007 — auth cookie + CSRF, jobs, acquisition/scrobble/import | après B-002 |
| B-008 — conformité 26/26 + mesures d'arène | après B-003…B-007 |

## B-001 — fait

- Go 1.27.3 via Nix (aucune installation globale), clone shallow de Navidrome v0.64.2 (34 Mo).
- Build `go build -tags=netgo,sqlite_fts5 .` → binaire 56 Mo (~5 min à froid), lancé avec une config pointant sur une copie des fixtures.
- `GET /ping` 200 ; `GET /rest/ping.view` répond en OpenSubsonic (`openSubsonic: true`, erreur 40 sans compte).
- UI web absente du build source (404) ; `--version` affiche `dev` sans les ldflags du Makefile.
- Script reproductible : `scripts/arena-b-setup.sh` (clone épinglé + build), dossier `.arena/` gitignoré.

## B-002 — bloqué

Deux conditions manquantes : un remote GitHub pour porter la CI et le fork, et la réservation effective des six semaines. Démarrer sans elles produirait une comparaison bidon. L'écart fonctionnel est documenté dans `apps/server-go/README.md`.
