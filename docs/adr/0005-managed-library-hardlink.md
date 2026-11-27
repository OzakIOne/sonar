# ADR-0005 — Bibliothèque gérée par hardlink, la base est la vérité

Statut : accepté (2026-11-27)

## Contexte

L'utilisateur télécharge déjà des fichiers (streamrip) dans des dossiers personnels et ne veut pas les perdre ni les dupliquer. Les tags riches (facettes, alias, multi-parents, provenance) ne rentrent pas dans les tags ID3/FLAC.

## Décision

Import par hardlink depuis l'inbox vers un arbre géré ; copie si le volume diffère. Les originaux ne sont jamais déplacés ni supprimés. La base est la source de vérité des tags riches ; à l'import, seuls les champs standard sont écrits dans les fichiers. Un export JSON des tags riches est disponible à la demande.

## Conséquences

- Aucune duplication sur le même volume, arbre lisible par beets/foobar/Navidrome.
- Supprimer la base ne perd pas les fichiers ; supprimer un fichier casse la piste (détection à la prochaine scan).
- Un tag riche n'est pas portable sans l'export : c'est un choix assumé, documenté dans l'UI.
- Les chemins multi-volumes et les noms invalides (casse, caractères) sont gérés à l'import, pas au stream.
