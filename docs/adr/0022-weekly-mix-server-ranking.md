# ADR-0022. Calculer le mix hebdomadaire côté serveur

Statut : contrat et parcours approuvés.

## Contexte

Le navigateur peut lire l'historique et interroger les tags en plusieurs appels. Cette approche ne donne pas une lecture cohérente des données et augmente le nombre de requêtes avec le volume d'écoute. La recherche par tags élargit ses correspondances aux descendants, ce qui ne convient pas à un score d'affinité exact.

## Décision

Le serveur calcule la sélection pour le compte authentifié et l'expose par une seule opération de lecture. La réponse est privée et non stockable. Elle contient uniquement la semaine, un état et les métadonnées nécessaires à la présentation des pistes. Aucun historique, poids ou chemin local ne traverse cette frontière. L'interface charge les métadonnées du lecteur à la demande lors d'un clic de lecture, sans stocker le mix hors de la session.

## Conséquences

La lecture est bornée et ne nécessite ni migration ni tâche planifiée. À données identiques le résultat garde le même ordre, sans promesse de figer les écoutes ou les tags toute la semaine. Le choix du pool privilégie les pistes ajoutées récemment ; une grande bibliothèque n'est pas entièrement représentée. La [spec P6](../spec/features/P6-weekly-mix.md) décrit le calcul, les seuils et les états vides.
