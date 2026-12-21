# Recherches récentes en bibliothèque

Statut : livré par [S12-005](../../tickets/S12-005-recent-library-searches.md).

Depuis **Bibliothèque**, reprendre une recherche déjà validée sans retaper son texte. La recherche continue à afficher les résultats pendant la frappe. Son historique enregistre uniquement les textes non vides validés avec **Rechercher** ou Entrée, jamais chaque frappe ou une arrivée par lien direct.

La liste est locale au navigateur et propre à chaque compte. Elle garde huit recherches distinctes, de la plus récente à la plus ancienne. Choisir une recherche réapplique son texte en conservant le tri et le tag actuels. **Effacer les recherches récentes** vide la liste sans effacer le champ ni modifier les résultats en cours. Se déconnecter masque la liste ; elle redevient disponible pour ce même compte après reconnexion.

Aucun envoi supplémentaire au serveur, aucune synchronisation, aucun historique de recherches DSL ou de fournisseurs distants. Si le stockage local est bloqué ou illisible, la recherche de bibliothèque reste utilisable. Si seul l'effacement échoue, la liste reste affichée et un message invite à réessayer.

## Vérification

- Saisir un texte sans valider : pas d'entrée après rechargement. Valider un texte non vide, en valider un autre, puis réappliquer le premier : la liste et les résultats reflètent le nouvel ordre.
- Recharger, effacer, recharger : l'effacement persiste, les filtres de la recherche active ne changent pas à l'effacement.
- Vérifier les doublons, les huit entrées max, un stockage invalide et deux identifiants de compte différents. Le plus récent équivalent d'un terme remplace le précédent, sans modifier la chaîne envoyée pour la recherche courante.
- Utiliser le formulaire et les boutons au clavier. Valider une composition de caractères ne déclenche pas un enregistrement avant la validation de la recherche. Un chargement retardé de la session ne retire ni le texte saisi ni le focus.
