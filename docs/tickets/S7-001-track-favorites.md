# S7-001. Gérer les favoris de piste depuis le dock

Statut : fait. Correctif `d8d0f2c4` pour le serveur et sa validation du DSL. Revue technique du contrat et de la migration, inventaire `special:downloaded` et essai de restauration rejoués le 7 décembre ([relevé](../favorites-upgrade-check.md)) ; la mise en service d'une instance attend l'approbation de l'exploitant. Voir la [spec P0](../spec/features/P0-track-favorites.md), l'[ADR-0014](../adr/0014-track-favorites.md) et l'[issue #1](https://github.com/OzakIOne/sonar/issues/1).

## Objectif et dépendances

Permettre à chaque compte de gérer et de retrouver ses favoris depuis le dock et le DSL. Le ticket dépend des sessions, de la bibliothèque et du lecteur existants. Avant le code applicatif, mettre à jour le domaine, geler OpenAPI, et régénérer le client. Consigner le travail de parité du fork Go dans le suivi de l'arène.

## Travail

1. Ajouter les opérations de favori et `Track.favorite` au contrat. Retirer `downloaded` de `SpecialFilter` et régénérer `@sonar/api-client` avec `pnpm --filter @sonar/api-client generate`.
2. Ajouter la table au schéma logique et une migration additive compatible avec les installations neuves. Implémenter les mutations côté repository, les deux chemins de projection `Track`, et le prédicat DSL lié au compte. Renvoyer le champ `Problem.position` pour le prédicat refusé.
3. Ajouter le bouton traduit au dock et à la feuille mobile. Charger l'état du serveur pour la piste et le compte courants, y compris quand la file est restaurée. Mettre à jour la fixture typée du lecteur sans cast.
4. Ajouter les tests de migration, d'isolation entre comptes, de conformité HTTP partagée et de rechargement du dock. Ajouter au dossier de revue l'inventaire des règles incompatibles, les instructions de sauvegarde et le résultat d'une restauration sur copie.

## Critères d'acceptation

- La migration fonctionne sur une base neuve et sur une base avant P0. Elle conserve les comptes, les pistes, les règles et les vues. La création répétée d'un favori garde une seule ligne et le même `created_at`.
- Le même compte peut lire `favorite: false`, ajouter deux fois le favori, lire `favorite: true`, puis le retirer deux fois. La conformité couvre le filtrage, sa négation et les réponses `401`, `403` et `404`. Le scénario avec deux comptes montre qu'un membre peut agir sans voir ni changer les favoris de l'autre compte.
- Une requête `special:downloaded` renvoie `422 invalid_query` avec une position numérique, y compris quand le prédicat vient après un autre filtre. La migration n'altère aucune expression existante.
- Les tests navigateur ajoutent puis retirent un favori sur ordinateur et mobile. Ils vérifient la persistance après rechargement, l'activation au clavier, le maintien de l'état confirmé en cas d'échec et le résultat d'une écriture retardée après un changement de piste.
- La suite partagée vérifie que `GET /openapi.json` correspond au document gelé. Une revue indépendante et une revue humaine valident le contrat et la migration avant fusion. Ne pas déclarer la conformité Go sans l'avoir exécutée contre le fork réel.

## Vérification

```sh
pnpm check
SONAR_BASE_URL="$BACKEND_TEST_URL" pnpm conformance
pnpm e2e apps/web/e2e/favorites.spec.ts apps/web/e2e/player.spec.ts
```

Préparer une base neuve avec les fixtures pour chaque backend selon le [guide de vérification](../verification.md). Lancer en plus le test de migration sur une base avant P0. Enregistrer les résultats séparés des backends Effect et Go.

## Hors périmètre

Se limiter aux parcours listés dans la [spec P0](../spec/features/P0-track-favorites.md). Ne pas ajouter de compte, de route de provisionnement de test, ni de réécriture automatique des règles.
