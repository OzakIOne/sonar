# Raccourcis personnalisables du lecteur

Statut : livré par [S7-003](../../tickets/S7-003-player-shortcuts.md).

Dans **Réglages → Lecture**, on peut modifier ou désactiver les touches du lecteur. Le jeu par défaut reste celui du lecteur actuel. Les préférences sont propres au profil du navigateur et survivent au rechargement. **Rétablir les valeurs par défaut** efface toutes les personnalisations.

## Comportement

- Une ligne par action du lecteur indique la touche actuelle. **Modifier** place le focus sur un champ de capture. La prochaine combinaison valide remplace le raccourci. **Par défaut** rétablit uniquement la touche par défaut de cette ligne quand elle a été personnalisée. Un interrupteur (rôle `switch`) active ou désactive le raccourci ; le désactiver retire la touche, l'activer rétablit la touche par défaut. **Modifier** reste disponible pour en choisir une autre (si la touche par défaut est déjà prise, la capture s'ouvre avec le conflit). `Échap` quitte la capture sans modifier la touche.
- Les touches réservées à la navigation et à la fermeture restent disponibles, notamment la palette, le préfixe `g`, les touches de navigation du navigateur et `Échap`. Les raccourcis des listes et les séquences de navigation ne sont pas personnalisables dans cette tranche.
- La capture accepte une touche seule ou avec `Alt`, dans la limite des touches transmises par le navigateur. Les combinaisons avec `Ctrl` ou `⌘` ne sont pas configurables. Une touche réservée ou déjà attribuée affiche une erreur sans changer le réglage.
- Aucun raccourci lecteur ne se déclenche pendant la capture ou la saisie dans un champ. Les séquences `g` et les interactions des dialogues gardent la priorité sur les raccourcis du lecteur.
- L'aide du lecteur et les attributs `aria-keyshortcuts` décrivent les touches actives, pas les valeurs par défaut si elles ont changé.

## Hors périmètre

Pas de synchronisation entre appareils, de raccourcis multimédias globaux du système ou de modification du contrat HTTP.
