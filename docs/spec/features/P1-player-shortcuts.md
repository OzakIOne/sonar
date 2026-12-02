# Raccourcis personnalisables du lecteur

Une personne qui écoute peut modifier ou désactiver les touches du lecteur dans **Réglages**. Le jeu par défaut reste celui du lecteur actuel. Les préférences sont propres au profil du navigateur et survivent au rechargement. **Rétablir les valeurs par défaut** efface toutes les personnalisations.

## Comportement

- Une ligne par action du lecteur indique la touche actuelle. **Modifier** place le focus sur un champ de capture. La prochaine combinaison valide remplace le raccourci. **Désactiver** retire le raccourci. `Échap` quitte la capture sans modifier la touche.
- Les touches réservées à la navigation et à la fermeture restent disponibles, notamment la palette, le préfixe `g`, les touches de navigation du navigateur et `Échap`. Les raccourcis des listes et les séquences de navigation ne sont pas personnalisables dans cette tranche.
- Une combinaison déjà affectée à une autre action indique le conflit sans écraser un réglage. Une touche que le navigateur ne transmet pas ne peut pas être capturée.
- Aucun raccourci lecteur ne se déclenche pendant la capture ou la saisie dans un champ. Les séquences `g` et les interactions des dialogues gardent la priorité sur les raccourcis du lecteur.
- L'aide du lecteur et les attributs `aria-keyshortcuts` décrivent les touches actives, pas les valeurs par défaut si elles ont changé.

## Hors périmètre

Pas de synchronisation entre appareils, de raccourcis multimédias globaux du système ou de modification du contrat HTTP.
