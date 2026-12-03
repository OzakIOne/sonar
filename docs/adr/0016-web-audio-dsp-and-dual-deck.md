# ADR-0016 — Chaîne DSP Web Audio optionnelle et double platine `<audio>`

Statut : accepté (2026-12-03) — amende ADR-0008

## Contexte

ADR-0008 interdisait tout moteur Web Audio pour préserver la lecture d'arrière-plan sur iOS PWA. Les besoins audio du lot P3 (égaliseur 10 bandes, enchaînement sans coupure, crossfade réglable, normalisation EBU R128) ainsi que l'amplification du volume au-delà de 100 % (S7-007) exigent un traitement du signal (gain, filtres biquad, rampe de fondu) impossible sur un unique élément `<audio>` nu.

## Décision

1. **Transport `<audio>` + MediaSession inchangé** : les pistes restent décodées par des éléments `HTMLAudioElement`, jamais par `AudioBufferSourceNode`. Quand aucune fonction DSP n'est active (volume ≤ 100 %, égaliseur inactif, crossfade = 0 s, normalisation inactive), aucun `AudioContext` n'est créé et le comportement reste strictement identique à ADR-0008.
2. **Chaîne DSP paresseuse** : dès qu'une fonction DSP est requise, un `AudioContext` unique relie chaque platine via `MediaElementAudioSourceNode` → `GainNode` de platine (normalisation + rampe de crossfade) → banque partagée de 10 `BiquadFilterNode` (32 Hz à 16 kHz, `peaking`, `Q = 1.4`) → `GainNode` maître (volume 0..2 et sourdine) → `destination`. Le contexte est repris (`resume()`) sur geste utilisateur et événement `play`.
3. **Double platine `<audio>` (active / veille)** : lorsque le gapless ou le crossfade est actif et qu'une piste suivante existe, la platine de veille précharge l'URL de flux (cache offline ou stream HTTP) avant la fin de la piste active.
   - En mode **gapless** (crossfade = 0 s), le passage à la fin de piste bascule instantanément sur la platine déjà prête sans aller-retour réseau.
   - En mode **crossfade** (1..12 s), la platine de veille démarre `crossfadeSeconds` avant la fin de la piste active avec rampe de gain symétrique ; toute action manuelle (suivant, précédent, saut, nouvelle file, seek) annule le fondu et nettoie la platine de veille.
4. **Normalisation EBU R128 mesurée au scan** : `ffmpeg -af ebur128=peak=true` mesure l'intensité intégrée (`loudness_lufs`, en LUFS) et le pic vrai (`loudness_peak_db`, en dBTP) à l'import/scan, stockés en colonnes nullables sur `tracks`. Le client applique un gain vers une cible de `-14 LUFS`, borné par le pic vrai (sans écrêtage) et plafonné à `[-12 dB, +12 dB]`. L'absence de `ffmpeg` ou de mesure n'interrompt jamais le scan ni la lecture (gain neutre = 1).

## Conséquences

- Les utilisateurs qui laissent le DSP éteint conservent le chemin natif `<audio>` sans coût ni risque iOS.
- L'égaliseur, le volume boost, la normalisation et le crossfade partagent un graphe unique sans double atténuation.
- La mesure EBU R128 ajoute deux colonnes nullables réversibles (`loudness_lufs`, `loudness_peak_db`) sur `tracks` et deux champs optionnels dans le contrat OpenAPI.
