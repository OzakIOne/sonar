# Export JSON de la bibliothèque

But : rendre les tags riches, les playlists et les vues **portables hors de sonar**, sans dépendre de la base (ADR-0005).

```bash
SONAR_DATA_DIR=./data pnpm --filter @sonar/server-effect db:export [chemin.json]
```

Le même document est disponible par HTTP : `GET /api/v1/library/export` (authentifié). L'écran Réglages → Données propose un bouton de téléchargement.

Par défaut : `data/exports/sonar-export-<horodatage>.json`.

## Format (version 1)

- `facets[]` : `{key, name, valueType, multiValued}` — la taxonomie déclarée.
- `tags[]` : `{facet, slug, name, color, hidden, aliases[], parents[{facet, slug}]}` — structure complète, parents par référence.
- `tracks[]` : `{title, artists[], album, isrc, mbid, format, path}` — identité lisible ; `isrc`/`mbid` servent de clé de rapprochement.
- `assertions[]` : `{target:{type, key}, tag:{facet, slug}, value, source, confidence}` — **la provenance est conservée** (`manual`, `auto`, `import`).
- `playlists[]` : `{owner, name, description, mode, rule, sortHint, items[{track:{title, artist}, position, origin}]}` — une playlist auto exporte sa **règle**, pas son contenu résolu.
- `views[]` : `{owner, name, query, sort}`.

## Limites

- Pas d'importeur inverse pour l'instant : le format documente la sortie, il ne promet pas encore un round-trip.
- Les fichiers ne sont pas exportés (ils vivent déjà sur disque) ; seules les métadonnées riches le sont.
- Un tag supprimé n'apparaît pas ; une assertion `auto` est exportée comme telle, pas rejouée.
