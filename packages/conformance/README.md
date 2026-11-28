# Conformance

Juge de l'arène (ADR-0010). Un backend qui ne passe pas toute la matrice ne peut pas gagner.

## Prérequis

- Un backend **neuf** (base vide) qui écoute.
- Les fixtures générées : `pnpm conformance:fixtures`.
- Le backend doit voir le dossier des fixtures comme inbox :

```bash
pnpm conformance:fixtures
mkdir -p /tmp/sonar-conformance/inbox
cp -R packages/conformance/fixtures/library/. /tmp/sonar-conformance/inbox/
SONAR_DB_PATH=/tmp/sonar-conformance/sonar.db \
SONAR_DATA_DIR=/tmp/sonar-conformance \
SONAR_INBOX_DIR=/tmp/sonar-conformance/inbox \
SONAR_ACQUISITION_MANIFEST="$PWD/packages/conformance/fixtures/acquisition/manifest.json" \
SONAR_IMPORT_DIR="$PWD/packages/conformance/fixtures/import" \
SONAR_SCROBBLE_OFFLINE=1 \
SONAR_LIBRARY_DIR=/tmp/sonar-conformance/library \
SONAR_CACHE_DIR=/tmp/sonar-conformance/cache \
SONAR_PORT=8080 \
pnpm --filter @sonar/server-effect server
```

Puis, dans un autre terminal :

```bash
SONAR_BASE_URL=http://127.0.0.1:8080 pnpm conformance
```

## Ce que la suite fait

1. Vérifie que le contrat servi (`/openapi.json`) est identique à `docs/spec/contract/openapi.yaml`.
2. Crée le compte owner (échoue si la base n'est pas neuve).
3. Déclenche un scan synchrone et vérifie 12 pistes / 3 albums / 4 artistes.
4. Exerce auth, pagination, tri invalide, recherche accentuée, `Range`/`HEAD`/`304`/`416`, transcodage AAC, pochettes, jobs, erreurs `problem+json`.
5. Valide chaque réponse JSON contre le schéma OpenAPI (ajv, JSON Schema 2020-12).
6. Écrit `report/conformance.json` et sort en code 1 au premier échec.

## Limites actuelles

- Suppose un backend local avec accès au dossier de fixtures.
- Matrice S1 seulement : tags, playlists, acquisition et scrobble arrivent avec S3/S4/S5.
- Pas encore de mesure de performance (voir `docs/spec/arena.md`).
