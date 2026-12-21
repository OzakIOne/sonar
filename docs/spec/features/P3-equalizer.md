# Spec — P3 : Égaliseur à bandes (S9-001)

Statut : livré par [S9-001](../../tickets/S9-001-equalizer.md).

## Objectif

Permettre à l'utilisateur d'ajuster la réponse en fréquence du lecteur via un égaliseur graphique à 10 bandes dans **Réglages → Lecture**, avec préréglages intégrés, profils personnalisés sauvegardés et persistance locale.

## Règles métier

- 10 bandes fixes : `32`, `64`, `125`, `250`, `500`, `1000`, `2000`, `4000`, `8000`, `16000` Hz.
- Gain par bande borné à `[-12, +12]` dB (pas de `0.5` dB dans l'interface).
- Désactivé par défaut (`enabled: false`, tous les gains à `0` dB). Tant qu'il est désactivé (et qu'aucune autre fonction DSP n'est active), aucun `AudioContext` n'est créé.
- Quand il est activé, 10 `BiquadFilterNode` (`type = "peaking"`, `Q = 1.4`) sont insérés dans la chaîne Web Audio du lecteur. Quand il est désactivé après activation, les filtres restent en place avec un gain à `0` dB (bypass neutre) sans couper la lecture.
- Préréglages disponibles : **Plat** (`flat`), **Basses** (`bass`), **Voix** (`vocal`), **Aigus** (`treble`), **Écoute nocturne** (`night`), plus détection automatique **Personnalisé** (`custom`) dès qu'une bande est modifiée manuellement.
- Un bouton **Réinitialiser** remet toutes les bandes à `0` dB.
- L'état (`enabled`, `bands`) est persisté dans `localStorage` (`sonar.player.equalizer`) et survit au rechargement.
- **Profils enregistrés** : un formulaire **Nom du profil** + **Enregistrer le profil** sauvegarde les 10 bandes courantes dans `localStorage` (`sonar.player.equalizer-profiles`), sous la forme d'une liste de `{ id, name, bands }`. Les noms sont coupés aux espaces superflus et limités à 60 caractères ; un nom déjà utilisé remplace les bandes du profil existant (comparaison insensible à la casse). Au plus 20 profils ; au-delà, un message d'erreur s'affiche sans rien écraser.
- Chaque profil enregistré peut être appliqué (remplace les bandes, sans changer `enabled`) ou supprimé. Les profils survivent au rechargement et se synchronisent entre onglets via l'événement `storage`.

## Hors périmètre

- Synchronisation serveur des profils d'égaliseur.
- Renommage d'un profil enregistré (le recréer avec le nouveau nom suffit).
- Égaliseur paramétrique (Q et fréquence libres).

## Erreurs attendues

- Valeurs corrompues ou hors bornes dans `localStorage` : ignorées ou bornées silencieusement à `[-12, +12]` dB, repli sur l'état plat désactivé.
- Profils corrompus, sans nom, en double ou hors bornes : ignorés ou normalisés silencieusement (bornes `[-12, +12]` dB, 20 profils maximum), jamais d'erreur bloquante.
- `AudioContext` absent ou en échec : le réglage reste modifiable et persisté sans exception, la lecture `<audio>` continue normalement.
