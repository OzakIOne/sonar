# S30-001. Générer les schémas du client depuis le contrat

Statut : fait.

## Objectif

`@sonar/api-client` ne recopie plus le contrat à la main. Un filtre, un corps ou un champ absent d'`openapi.yaml` ne compile pas.

## Dépendance ajoutée

`typed-openapi` 4.1.0 (MIT), en `devDependencies` de `packages/api-client`. Il remplace `openapi-typescript`, lancé par `pnpm dlx` avec TypeScript 5. Il produit les types **et** les schémas Effect ; l'ancien outil ne produisait que les types, d'où 167 schémas écrits à la main dont moins de la moitié étaient comparés au contrat. Rien de l'outil n'arrive à l'exécution.

## Choix

- `schemasOnly` : le client garde ses noms d'appel, son CSRF et `SonarApiError`. Le client généré ne connaît pas ces règles.
- `validation: "loose"` : le client vérifie la structure. Les bornes et les formats restent au serveur.
- Les deux fichiers générés sont commités, pour que la revue voie un changement de contrat.

## Preuve

- `scripts/api-client-generated.test.ts` : un fichier généré différent du contrat échoue.
- `packages/api-client/src/index.test.ts` : `tracks({ favorite: true })` et `tracks({ sort: "bogus" })` ne compilent pas.
