# ADR-0012 — Layout client : console dense, panneau de droite = règle de playlist

Statut : accepté (2026-11-27). Remplace l'hésitation A/B/C de S2.

## Contexte

Trois prototypes existaient (console dense, curation, lecteur). L'objectif est un usage quotidien solo puis familial, sur desktop et téléphone, avec le moteur de tags comme différenciateur. La curation doit être rapide au clavier, mais le produit n'est pas un outil de catalogage : la lecture et les playlists hybrides comptent autant.

## Décision

1. **Variante A — console dense** à trois colonnes : rail de navigation, contenu, inspecteur.
2. **Panneau de droite = éditeur de règle de playlist** : mode (manuelle/auto/hybride), règle DSL, exemples, `Aperçu` non enregistré, `Enregistrer`. Il suit la playlist sélectionnée via un état partagé (`focusPlaylist`).
3. **Clavier d'abord** : `/` focalise la recherche, `j`/`k` (ou flèches) déplacent la sélection dans les listes, `Entrée` lit la sélection, `Espace` pause/lecture, `Alt+←/→` piste précédente/suivante.
4. **Mobile** : la même console se replie — rail horizontal, inspecteur masqué sous 1080 px, une seule colonne sous 760 px. Pas de coquille séparée en v1 ; coquille native seulement si l'usage téléphone le justifie (ADR-0011 pour CarPlay/natif).
5. **Pas d'onglet lecteur plein écran** : la barre de lecture collante suffit ; un mode plein écran viendra si les captures d'usage le demandent.

## Conséquences

- Le panneau de droite ne montre que la règle de playlist : l'inspecteur de tags vit dans les pages tags/album/piste, pas dans une colonne permanente.
- Toute page doit rester lisible sans le panneau (mobile, < 1080 px).
- Les trois prototypes sont archivés comme artefacts de décision, pas comme cibles à fusionner.
