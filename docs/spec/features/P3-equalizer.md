# Spec — P3 : Égaliseur à bandes (S9-001)

## Objectif

Permettre à l'utilisateur d'ajuster la réponse en fréquence du lecteur via un égaliseur graphique à 10 bandes dans **Réglages → Lecture**, avec préréglages intégrés et persistance locale.

## Règles métier

- 10 bandes fixes : `32`, `64`, `125`, `250`, `500`, `1000`, `2000`, `4000`, `8000`, `16000` Hz.
- Gain par bande borné à `[-12, +12]` dB (pas de `0.5` dB dans l'interface).
- Désactivé par défaut (`enabled: false`, tous les gains à `0` dB). Tant qu'il est désactivé (et qu'aucune autre fonction DSP n'est active), aucun `AudioContext` n'est créé.
- Quand il est activé, 10 `BiquadFilterNode` (`type = "peaking"`, `Q = 1.4`) sont insérés dans la chaîne Web Audio du lecteur. Quand il est désactivé après activation, les filtres restent en place avec un gain à `0` dB (bypass neutre) sans couper la lecture.
- Préréglages disponibles : **Plat** (`flat`), **Basses** (`bass`), **Voix** (`vocal`), **Aigus** (`treble`), **Écoute nocturne** (`night`), plus détection automatique **Personnalisé** (`custom`) dès qu'une bande est modifiée manuellement.
- Un bouton **Réinitialiser** remet toutes les bandes à `0` dB.
- L'état (`enabled`, `bands`) est persisté dans `localStorage` (`sonar.player.equalizer`) et survit au rechargement.

## Hors périmètre

- Synchronisation serveur des profils d'égaliseur.
- Préréglages nommés personnalisés par l'utilisateur.
- Égaliseur paramétrique (Q et fréquence libres).

## Erreurs attendues

- Valeurs corrompues ou hors bornes dans `localStorage` : ignorées ou bornées silencieusement à `[-12, +12]` dB, repli sur l'état plat désactivé.
- `AudioContext` absent ou en échec : le réglage reste modifiable et persisté sans exception, la lecture `<audio>` continue normalement.
