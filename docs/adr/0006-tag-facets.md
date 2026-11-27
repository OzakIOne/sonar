# ADR-0006 — Tags par facettes typées avec alias, multi-parents et provenance

Statut : accepté (2026-11-27)

## Contexte

Le modèle « tags plats » échoue : explosion, homonymes, conflit hiérarchie/facette, pas de seuils ni de négation. Le modèle imbriqué simple échoue aussi : une seule lignée d'ancêtres, donc obligation de choisir entre manga et anime, entre genre et occasion. La vidéo TagStudio montre la sortie : des tags qui portent des tags, des alias, des groupes.

## Décision

- Facette = colonne typée (`enum`, `number`, `date`, `text`), jamais un préfixe dans une chaîne.
- Tag = nom libre + slug unique par facette + alias + parents multiples (attribute-value).
- Assertion = tag + cible (`track|album|artist`) + valeur optionnelle + provenance + confiance.
- Héritage album/artiste résolu à la requête, précédence piste > album > artiste pour les scalaires, union pour le multi.
- `recent`, `old` ne sont pas des tags : ce sont des filtres de date.
- `version` est une facette auto-détectée depuis le titre, corrigeable, tracée `auto`.

## Conséquences

- Les requêtes composées (`genre:rap-fr contexte:soirée`) deviennent triviales ; les sous-playlists sont des vues, pas des copies.
- Un tag peut vivre dans plusieurs parents sans duplication de données.
- Coût : jointures et substitution transitive à surveiller (index `(tag_id, track_id)` et CTE récursive bornée).
- L'UI doit toujours montrer la provenance et permettre de taguer un album sans polluer les pistes.
