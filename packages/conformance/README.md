# Conformance

Juge de l'arène (ADR-0010). Un backend qui ne passe pas toute la matrice ne peut pas gagner.

## Prérequis

Suivez la [procédure de vérification](../../docs/verification.md#conformance-juge-du-contrat) pour démarrer un backend de test avec une base neuve, des fixtures et un port dédié. La suite écrit des données : ne ciblez pas une instance déployée.

## Ce que la suite fait

1. Vérifie que le contrat servi (`/openapi.json`) est identique à `docs/spec/contract/openapi.yaml`.
2. Crée le compte owner (échoue si la base n'est pas neuve).
3. Déclenche un scan synchrone et vérifie 12 pistes / 3 albums / 4 artistes.
4. Exerce auth, pagination, tri invalide, recherche accentuée, `Range`/`HEAD`/`304`/`416`, transcodage AAC, pochettes, jobs, erreurs `problem+json`.
5. Valide chaque réponse JSON contre le schéma OpenAPI (ajv, JSON Schema 2020-12).
6. Écrit `report/conformance.json` et sort en code 1 au premier échec.

## Limites actuelles

- Suppose un backend local avec accès au dossier de fixtures.
- La suite vérifie aussi les tags, les favoris, le DSL, les playlists, l'acquisition et le scrobble. Le backend Go n'a pas encore passé cette suite.
- Pas encore de mesure de performance (voir `docs/spec/arena.md`).
