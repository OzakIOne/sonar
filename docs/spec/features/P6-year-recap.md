# Spec — P6 : récapitulatif annuel (S12-001)

Statut : livré par [S12-001](../../tickets/S12-001-year-recap.md).

## Objectif

Donner à chaque compte un bilan de son année d'écoute, lisible dans l'application et exportable en image, comme Spotify Wrapped ou Apple Replay. Le récapitulatif compose des routes déjà gelées (`GET /api/v1/scrobbles`, `GET /api/v1/tracks/{id}`) et vit entièrement dans le client web : aucun changement de contrat, aucune migration. Toutes les décisions sont des portes à double sens.

Le mix hebdomadaire, second volet de P6, fera l'objet d'une spec séparée.

## User story

En tant qu'auditeur, je veux voir ce que j'ai le plus écouté cette année, puis partager une carte de mon année.

## Règles métier

### Accès

- Route `/recap?year=AAAA`. Sans `year`, ou avec une valeur qui n'est pas exactement quatre chiffres entre 2000 et l'année courante, la page montre l'année courante.
- Entrée **Mon année** dans l'en-tête de la page Historique.
- Liens **Année précédente** et **Année suivante** ; l'année précédente n'existe pas pour 2000, l'année suivante n'existe pas pour l'année courante.

### Données

- Les écoutes viennent de `GET /api/v1/scrobbles?from=…&to=…&sort=playedAt&limit=200`, page après page, jusqu'à `total`. `from` est le 1er janvier à 00:00 heure locale, `to` le 31 décembre à 23:59:59.999 heure locale, tous deux en RFC 3339 UTC (`to` est inclusif côté serveur).
- Les morceaux distincts sont hydratés par `GET /api/v1/tracks/{id}`, avec une concurrence bornée à 6. Un morceau supprimé (`404`) compte dans les minutes et le nombre d'écoutes, mais sort des classements. Une réponse `429` est réessayée jusqu'à 4 fois avec un délai exponentiel à partir de 500 ms. Toute autre erreur fait échouer la page, qui propose de réessayer.
- Le résultat est mis en cache et persisté (`persist: true`, 5 minutes de fraîcheur) : revenir sur une année ne relance pas le calcul.

### Calcul

- **Minutes écoutées** : somme de `durationPlayedMs` des écoutes de l'année, arrondie à la minute inférieure.
- **Écoutes** : nombre d'écoutes de l'année. **Morceaux** : nombre de morceaux distincts.
- **Top morceaux** : les 5 morceaux les plus écoutés ; à égalité, le plus de temps écouté, puis le titre.
- **Top artistes** : les 5 artistes les plus écoutés. Une écoute compte une fois pour chaque artiste crédité du morceau. À égalité, le nom.
- **Genre de l'année** : le tag de facette `genre`, non masqué, porté par le plus d'écoutes ; à égalité, le nom. Absent si aucune écoute n'a de genre.
- **Mois record** : le mois local qui compte le plus d'écoutes ; à égalité, le plus tôt dans l'année.

### Affichage

- La page affiche la carte du récapitulatif en HTML (texte lisible, accessible), au format 9:16 retenu dans le [prototype](../../prototypes/p6-recap-card.html) (variante A, « Story »).
- Une liste sans élément (par exemple tous les morceaux supprimés) n'est pas affichée.
- Année sans écoute : état vide avec un lien vers la bibliothèque, sans carte ni export.

### Export

- **Télécharger l'image** dessine la carte sur un canvas de 1080 × 1920 px et enregistre `sonar-recap-AAAA.png`.
- **Partager** n'apparaît que si le navigateur sait partager un fichier (`navigator.canShare({ files })`). Il ouvre la feuille de partage du système avec la même image. Une annulation par l'utilisateur n'affiche rien. Si le navigateur refuse le partage (`NotAllowedError`, activation utilisateur perdue pendant la génération), l'image est téléchargée à la place.
- Un échec de génération ou de partage affiche un toast d'erreur.

## Hors périmètre

- Agrégation côté serveur (`GET /api/v1/stats/year`) : à proposer au contrat dès qu'un compte dépasse 20 000 écoutes ou 3 000 morceaux distincts sur une année (100 pages d'écoutes, 3 000 lectures de morceau).
- Pochettes dans l'image exportée.
- Comparaison avec l'année précédente, minutes par artiste.

## Erreurs attendues

- `401` : parcours existant de reconnexion.
- `404` sur un morceau : l'écoute reste comptée mais sort des classements.
- `429` : réessayé, puis échec de la page.
- Partage annulé (`AbortError`) : aucun message. Partage refusé (`NotAllowedError`) : téléchargement.

## Vérification

```bash
pnpm lint && pnpm typecheck && pnpm test && pnpm fmt:check && pnpm conformance
pnpm exec playwright test apps/web/e2e/recap.spec.ts apps/web/e2e/a11y.spec.ts
```
