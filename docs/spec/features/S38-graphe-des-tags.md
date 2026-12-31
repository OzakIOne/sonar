# S38. Graphe des tags

Statut : spécifié le 31 décembre 2026. Ticket : [S38-001](../../tickets/S38-001-graphe-des-tags.md).

## Parcours

- Sur la page `/tags`, un sélecteur bascule entre la vue **Liste** (par défaut) et la vue **Graphe** (`?view=graph`). La recherche et le filtre par catégorie s'appliquent aux nœuds visibles.
- En **vue globale**, chaque tag est un nœud dimensionné selon son nombre de pistes effectives (`trackCount`) et coloré selon sa couleur propre ou sa facette.
- Deux types de liens relient les tags :
  - les liens **parent / enfant** (`tag_parents`), orientés de l'enfant vers le parent ;
  - les liens de **co-occurrence**, non orientés et pondérés par le nombre de pistes partageant les deux tags effectifs (même entre facettes différentes), filtrables par un seuil minimal et masquables d'un clic.
- Le graphe se manipule au pointeur et au tactile : déplacement (pan), zoom, glisser d'un nœud, réinitialisation du cadrage et recherche rapide.
- Cliquer sur un tag passe en **focus local** (`?view=graph&tag=<tagId>`) : le tag choisi, ses voisins directs (parents, enfants, co-occurrences) ainsi que ses artistes (jusqu'à 20) et pistes (jusqu'à 30) issus de `GET /api/v1/tags/{tagId}/tracks` apparaissent autour de lui, reliés aux autres tags voisins qu'ils portent.
- Un panneau d'inspecteur détaille le tag focal (catégorie, nombre de pistes, parents, enfants, principales co-occurrences) et propose d'ouvrir le tag dans l'éditeur Liste, de lancer une recherche DSL sur ce tag ou de revenir à la vue globale.
- En focus local, cliquer sur un artiste ouvre sa page ; cliquer sur une piste lance sa lecture dans le lecteur.

## Contrat

- `GET /api/v1/tags/graph` → `200 TagGraph`.
  - Paramètres de requête :
    - `minCooccurrence` : entier dans `1..1000` (défaut `1`). Valeur hors plage ou non entière → `422 invalid_limit`.
    - `includeHidden` : booléen `true|false` (défaut `false`). Valeur autre → `422 invalid_filter`.
  - Réponse `TagGraph = { nodes: TagGraphNode[], parentEdges: TagParentEdge[], cooccurrenceEdges: TagCooccurrenceEdge[] }` :
    - `TagGraphNode = { id, facet, slug, name, color, hidden, trackCount }` ;
    - `TagParentEdge = { childId, parentId }`, limitée aux paires dont les deux extrémités figurent dans `nodes` ;
    - `TagCooccurrenceEdge = { sourceId, targetId, weight }` avec `sourceId < targetId`, `weight >= minCooccurrence`, triée par `weight` décroissant puis identifiants, bornée aux 500 paires les plus fortes.
  - Les effectifs `trackCount` et les co-occurrences portent sur les pistes visibles de la bibliothèque et leurs tags effectifs (assertions directes de piste, d'album et d'artiste).
  - Session ou jeton de lecture requis (`401` sans authentification). Lecture seule, aucune mutation.
- Le focus local réutilise `GET /api/v1/tags/{tagId}/tracks?limit=30` existant pour charger pistes et artistes associés.

## Hors périmètre

Pas d'édition des liens parent-enfant par glisser-déposer sur le canevas, pas de persistance serveur des positions de nœuds, pas d'export image, pas de route dédiée dans la navigation principale.
