# Ticket S23-003 — Page de recherche unifiée côté web

Statut : fait. Vérifié par `pnpm check` et `pnpm conformance` (59/59).

## Objectif

Une page `/search?q=` qui montre la bibliothèque puis les services tiers par onglet, selon [S23](../spec/features/S23-unified-search.md).

## Critères d'acceptation

1. La barre de recherche globale mène à `/search?q=` et se resynchronise avec l'URL de cette page.
2. Meilleur résultat, puis pistes, albums, artistes et tags locaux, chacun avec « Tout voir ».
3. Section **Ailleurs** : onglets Deezer et MusicBrainz accessibles au clavier ; seul l'onglet actif interroge `/search/remote`.
4. Un résultat possédé mène à la page locale ; sinon **Acquérir** appelle streamrip ou Lidarr selon `acquisition`, et un `403` affiche le message réservé au propriétaire.
5. Les messages « désactivé » et « indisponible » remplacent la liste d'un onglet sans toucher au reste ; tout texte passe par l'i18n.

## Vérification

```sh
pnpm exec vitest --run apps/web/src/effect-pages/search-page.test.ts apps/web/src/effect-pages/global-search.test.ts
pnpm check
```
