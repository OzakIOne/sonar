# ADR-0039. Figer, alléger et durcir les images Docker

Statut : accepté le 25 décembre 2026.

## Contexte

L'image serveur pesait 800 à 930 Mo, dont 399 Mo pour le seul `ffmpeg` de Debian et ses bibliothèques. Les images de base suivaient des étiquettes mobiles (`node:24-bookworm-slim`, `caddy:2-alpine`), donc deux constructions du même commit pouvaient différer. Le `npm` livré avec l'image Node portait des vulnérabilités sans servir à l'exécution. La copie des `node_modules` paquet par paquet a déjà cassé l'image une fois. La CI reconstruisait tout à chaque passage, sans analyse de vulnérabilités.

## Décision

- **ffmpeg statique** : `ffmpeg` et `ffprobe` viennent de `mwader/static-ffmpeg` (binaires statiques, amd64 et arm64, avec `libopus`, `aac`, `libmp3lame`, `libvorbis`, `flac` et le filtre `ebur128`). C'est la dépendance ajoutée par cette décision. Elle remplace le paquet Debian : 238 Mo au lieu de 399.
- **Base Debian 13** : `node:24.24.0-trixie-slim`. `npm`, `npx` et `corepack` sont retirés de l'image d'exécution.
- **Images figées par digest** : chaque `FROM`, chaque `COPY --from=<image>` et chaque `image:` tierce des fichiers Compose porte `@sha256:`. `scripts/dockerfiles.test.ts` refuse une image non figée. Dependabot propose les montées (images Docker, Compose, actions GitHub) chaque semaine.
- **Arbre installé copié d'un bloc** : l'étape d'exécution reprend tout `/app` depuis l'étape `deps`, puis les sources. L'étape `deps` ne reçoit que des `package.json`, donc modifier du code ne relance pas `pnpm install`.
- **Exécution durcie** : `server`, `web` et `caddy` tournent sans root, avec `read_only`, un `tmpfs` sur `/tmp` et `cap_drop: ALL`. Caddy écrit sa configuration dans `/tmp`.
- **CI** : construction par Buildx avec le cache GitHub Actions. Trivy (`aquasec/trivy`, image figée) fait échouer la CI sur toute vulnérabilité HIGH ou CRITICAL corrigeable. `.trivyignore.yaml` ne tolère que les failles du binaire officiel de Caddy, avec une date d'expiration.
- **Publication** : un tag `v*` publie `sonar-server` et `sonar-web` sur GHCR, en amd64 et arm64, avec SBOM et provenance.

## Conséquences

- Image serveur : 654 Mo (contre 932). Image web : 72 Mo.
- Une montée d'image passe par une PR Dependabot ou un digest mis à jour à la main ; une étiquette mobile ne passe plus `pnpm check`.
- Le binaire statique ne suit plus les correctifs de sécurité de Debian : ce sont les PR Dependabot et l'analyse Trivy de la CI qui signalent une version à remplacer.
- Un plugin qui écrirait hors de `SONAR_DATA_DIR` ou de `/tmp` échoue désormais au lieu de modifier l'image.
