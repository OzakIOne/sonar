# S25-002. Afficher les recommandations dans Découverte

Statut : fait le 21 décembre 2026. Règles : [P11](../spec/features/P11-recommendations.md). Dépend de [S25-001](S25-001-recommandations-serveur.md).

Preuves : [`recommendations.test.ts`](../../apps/web/src/effect-pages/recommendations.test.ts) vérifie l'origine de chaque proposition, les états vides et l'erreur avec réessai, dans Découverte.

## Objectif

Ajouter la carte **Recommandé pour toi** à la page Découverte : elle lit `GET /api/v1/recommendations` pour le compte courant, affiche l'origine de chaque proposition et permet de lire la sélection ou de l'enregistrer en playlist.

## Critères d'acceptation

- Client `@sonar/api-client` : schéma `Recommendations` compatible avec le contrat, méthode `api.recommendations.list()`.
- Carte rendue dans Découverte, avant la recherche de fournisseur : état prêt (jusqu'à 30 lignes, origine lisible par ligne), états vides `no_signal`, `no_local_match`, `disabled` avec un message dédié chacun, erreur avec réessai.
- Lecture : la sélection remplace la file par les pistes recommandées ; enregistrement : playlist privée créée avec les mêmes pistes.
- Toute la copie visible passe par `@sonar/i18n`, en français et en anglais.
- Portée par compte : changer de compte invalide la requête, comme le mix hebdomadaire.

## Hors périmètre

Réglage serveur exposé dans l'interface, retour de feedback, lecture automatique, remplacement de la carte du mix.

## Vérification

```sh
pnpm check
```
