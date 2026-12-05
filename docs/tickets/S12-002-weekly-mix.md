# S12-002. Proposer le contrat du mix hebdomadaire

## Objectif

Préparer la première tranche vérifiable du [mix P6](../spec/features/P6-weekly-mix.md). Comparer la réutilisation des requêtes existantes à une lecture serveur agrégée, puis soumettre au choix la surface minimale. La [variante d'écran](../prototypes/p6-weekly-mix.md) peut être choisie séparément.

## Critères d'acceptation

- Identifier la provenance des écoutes et des tags effectifs, les limites de lecture et les raisons de ne pas réutiliser le classement de la radio tel quel.
- Rendre le classement reproductible dans une semaine et documenter les cas de signal insuffisant et de bibliothèque sans candidat. Distinguer une liste vide d'une erreur réseau.
- Aucun état d'écoute, identifiant d'un autre compte ou chemin local dans le résultat. Préparer un test de conformité à deux comptes sur une base isolée.
- Si une route est proposée, en documenter un brouillon non servi, le mettre en revue avant de le geler et générer les types à partir du contrat approuvé. Si aucune route n'est ajoutée, tester des volumes élevés d'écoutes sur les opérations existantes avant de retenir cette approche.

## Hors périmètre

Pas d'acquisition, requête de découverte distante, export, tâche planifiée, migration ni lecture automatique. Aucune intervention sur P5, A2 ou Subsonic.

## Vérification

```sh
pnpm check:contract
```

La tranche d'implémentation ajoutera le scénario HTTP si nécessaire et le parcours Chromium du mix.
