# Spec — P3 : Enchaînement sans coupure (gapless) et fondu enchaîné (crossfade) (S9-002)

Statut : livré par [S9-002](../../tickets/S9-002-gapless-crossfade.md).

## Objectif

Supprimer le silence d'attente réseau entre deux pistes enchaînées (gapless) et proposer un fondu enchaîné réglable (crossfade, 0 à 12 secondes) dans **Réglages → Lecture**.

## Règles métier

- **Double platine `<audio>`** : le lecteur maintient une platine active et une platine de veille créée paresseusement.
- **Préchargement** : quand `gapless` est activé ou `crossfadeSeconds > 0`, dès que la piste active entre dans la fenêtre de préchargement (`max(15 s, crossfadeSeconds + 3 s)` avant la fin) et qu'une piste suivante naturelle existe (hors `repeat: "one"` et hors minuteur `track-end`), la platine de veille précharge l'URL de flux (cache offline ou stream HTTP).
- **Enchaînement sans coupure (`gapless`)** : activé par défaut (`true`), persisté dans `localStorage` (`sonar.player.gapless`). Quand la piste active se termine et que la platine de veille est déjà chargée pour la piste suivante, la bascule se fait immédiatement sur cette platine sans nouvelle requête d'URL ni rechargement.
- **Fondu enchaîné (`crossfadeSeconds`)** : désactivé par défaut (`0`), entier borné à `[0, 12]` secondes, persisté dans `localStorage` (`sonar.player.crossfade-seconds`).
  - Quand `crossfadeSeconds > 0` et que la piste active entre dans les `min(crossfadeSeconds, duration / 2)` dernières secondes avec la platine de veille prête, la piste suivante démarre en parallèle avec une rampe de gain symétrique (`1 → 0` sur la piste sortante, `0 → 1` sur la piste entrante) via les `GainNode` de platine Web Audio (ou repli progressif sur `element.volume` si `AudioContext` est absent).
  - À la fin de la fenêtre de fondu, la platine sortante est mise en pause et libérée.
- **Annulation propre** : toute action manuelle (piste suivante/précédente, saut dans la file, nouvelle file, recherche dans la piste, pause/arrêt, changement d'ordre rendant la piste préchargée obsolète) annule le fondu en cours et nettoie la platine de veille.

## Hors périmètre

- Crossfade intra-piste (repeat-one) ou sur pistes de durée inconnue / nulle.
- Suppression d'échantillons de padding MP3/AAC au niveau décodeur binaire (le décodage reste celui de `HTMLAudioElement`).

## Erreurs attendues

- Valeurs corrompues dans `localStorage` : repli sur `gapless: true`, `crossfadeSeconds: 0`.
- Si le préchargement de la platine de veille échoue ou n'est pas encore prêt au moment de la fin de piste, le lecteur bascule sur le chemin de chargement standard sans bloquer la file.
