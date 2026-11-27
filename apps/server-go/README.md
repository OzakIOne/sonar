# Backend B — fork Navidrome (Go)

Statut : **préparation d'arène, pas d'implémentation**. Décision et timebox dans l'ADR-0010.

## Stratégie

- Navidrome **v0.64.2** épinglé (dernière release stable au moment de la préparation).
- Le fork n'est **pas vendu dans le monorepo** : des milliers de fichiers Go noieraient le repo et rendraient la revue illisible. Il vit dans `.arena/navidrome` (gitignoré), cloné et buildé par `scripts/arena-b-setup.sh`.
- Le fork doit exposer **le même contrat** que le backend A (`docs/spec/contract/openapi.yaml`) et passer la **même suite de conformité**. Aucun endpoint Subsonic n'est exposé au client sonar.

## Ce que Navidrome fournit déjà

- Scan de bibliothèque (ffmpeg/ffprobe), extraction de métadonnées, pochettes, transcodage, stream avec `Range`.
- Base SQLite avec migrations et utilisateurs.
- API Subsonic/OpenSubsonic et clients mobiles existants.

## Ce qu'il faut construire par-dessus (écart mesuré, pas supposé)

1. **Couche REST conforme au contrat** : nos chemins `/api/v1/*`, nos schémas, nos `problem+json`, notre pagination/sort allowlist — les handlers Subsonic ne sont pas réutilisables tels quels.
2. **Moteur de tags** : tables `facets`, `tags`, `tag_aliases`, `tag_parents`, `{track,album,artist}_tags` avec provenance et valeurs typées ; migrations additives ; résolution effective avec précédence (identique à l'ADR-0006).
3. **Requêtes DSL** : parseur + évaluation SQL sur les assertions effectives (même sémantique que S3-003).
4. **Playlists hybrides** : le modèle Navidrome est statique ; pins, exclusions, gel et règles sont à ajouter.
5. **Auth** : sessions cookie + CSRF comme le contrat (les utilisateurs Navidrome restent la source des comptes).
6. **Acquisition/scrobble/import** : adaptés sur les mêmes tables/jobs que le contrat.

C'est un fork substantiel, pas un adaptateur de 200 lignes. L'arène dira si le socle Go compense ce coût.

## État vérifié

- Go 1.27.3 via `nix shell nixpkgs#go` ; `go build -tags=netgo,sqlite_fts5 .` (les tags sont obligatoires, `main.go` référence `buildtags.NETGO` et `SQLITE_FTS5`).
- Binaire 56 Mo, build ~5 min à froid (cgo + sqlite_fts5).
- `GET /ping` → 200 ; `GET /rest/ping.view?...` → `openSubsonic: true`, erreur 40 sans compte.
- UI web absente du build source (404) : les assets ne sont pas dans le clone ; le binaire de release les embarque. À prendre en compte pour l'arène (on ne compare pas les UI).
- `--version` affiche `dev` : il manque les `-ldflags` du Makefile.

## Arène

Timebox 6 semaines, critères dans `docs/spec/arena.md` (conformité éliminatoire, 40/25/20/15). Le fork doit tourner sur la même machine, la même bibliothèque et la même suite de conformité que le backend A.
