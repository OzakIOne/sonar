# Spec — P3 : Normalisation au scan (EBU R128) (S9-003)

Statut : livré par [S9-003](../../tickets/S9-003-loudness-normalization.md).

## Objectif

Mesurer l'intensité sonore perçue (EBU R128) et le pic vrai de chaque piste après le scan bibliothèque, stocker ces mesures sur la piste, les exposer dans le contrat HTTP, et permettre au lecteur web de normaliser le volume vers `-14 LUFS` sans écrêtage.

## Règles métier

- **Mesure après le scan** : le scan n'exécute plus `ffmpeg`. Il écrit la piste avec `loudness_lufs` et `loudness_peak_db` à `NULL`, puis une tâche `backfill` mesure les pistes qui en manquent ([ADR-0027](../../adr/0027-loudness-hors-du-scan.md)). Pour chaque piste, `ffmpeg -nostats -i <path> -af ebur128=peak=true -f null -` extrait du bloc `Summary:` :
  - `loudness_lufs` : intensité intégrée (`I: <valeur> LUFS`), flottant fini (ex. `-11.4`).
  - `loudness_peak_db` : pic vrai (`Peak: <valeur> dBFS`), flottant fini (ex. `-0.8`).
- **Tâche de mesure** : `backfill` pagine par `id` sur `loudness_lufs IS NULL AND missing = 0`, par lots, avec une concurrence bornée ; son avancement est publié dans `jobs.progress` et un backfill déjà en cours n'est pas doublé. `library:loudness` la lance à la demande.
- **Résilience** : si `ffmpeg` est absent, échoue ou produit un fichier silencieux (`-inf`), les mesures restent `null`, la tâche continue, et le scan lui-même n'échoue jamais pour cette raison.
- **Stockage et migration** : deux colonnes nullables (`loudness_lufs REAL`, `loudness_peak_db REAL`) ajoutées à `tracks` via la migration idempotente `4_track_loudness` (porte réversible, aucune donnée perdue).
- **Contrat HTTP** : les champs optionnels nullables `loudnessLufs` et `loudnessPeakDb` sont ajoutés au schéma `Track` dans `docs/spec/contract/openapi.yaml` et régénérés dans `@sonar/api-client`.
- **Normalisation côté lecteur** :
  - Réglage local **Normalisation du volume (EBU R128)** dans **Réglages → Lecture**, désactivé par défaut (`false`), persisté dans `localStorage` (`sonar.player.normalization`).
  - Cible : `-14 LUFS`.
  - Gain en dB : `clamp(-14 - loudnessLufs, -12, +12)`, puis plafonné par le pic vrai (`Math.min(gainDb, -loudnessPeakDb)` quand `loudnessPeakDb` est présent) afin d'éviter l'écrêtage numérique.
  - Gain linéaire appliqué sur le `GainNode` de platine (`10 ** (gainDb / 20)`), combiné proprement avec le crossfade et le volume maître. Si une piste n'a pas de mesure (`loudnessLufs == null`), gain neutre `1`.

## Hors périmètre

- Normalisation par album (album gain) distincte du track gain.
- Ré-encodage ou modification des fichiers audio sur disque.

## Erreurs attendues

- Piste sans mesure EBU R128 : lecture à gain `1` sans erreur.
- `AudioContext` indisponible : si le gain calculé est `< 1`, repli possible via `element.volume` borné à `[0, 1]`, sinon gain `1` sans exception.
