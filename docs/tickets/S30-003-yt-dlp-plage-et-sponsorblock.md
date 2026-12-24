# S30-003. yt-dlp : plage de téléchargement et SponsorBlock

Statut : à faire, indépendant de S30-001. Règles : [S30](../spec/features/S30-decoupe-des-pistes.md), plugin : [S20](../spec/features/S20-plugin-yt-dlp.md).

## Objectif

Couper l'audio téléchargé par yt-dlp avant son arrivée dans l'inbox, selon S30.

## Lots

- **A. Python** : `sectionStart`, `sectionEnd` et `removeNonMusic` dans `parse_request` ; `download_ranges` et les post-traitements `SponsorBlock` et `ModifyChapters` (`music_offtopic`) dans `build_options` ; tests pytest.
- **B. Adaptateur** : schémas de `download` et de `config` (`removeNonMusic`, désactivé par défaut).
- **C. Panneau** : début et fin optionnels, grisés quand la playlist est cochée, case **Retirer les parties non musicales** avec la mention SponsorBlock, en français et en anglais.

## Critères d'acceptation

- Une plage avec `playlist: true` est refusée avec `invalid_input`.
- `sectionEnd ≤ sectionStart` est refusé avec `invalid_input`.
- Une vidéo sans segment SponsorBlock arrive entière, sans erreur.

## Vérification

```sh
pnpm check
uv run --project plugins/yt-dlp/python pytest
```
