# P1 — Volume au-delà de 100 %

Statut : livré par [S7-007](../../tickets/S7-007-volume-boost.md).

Ticket du lot P1 de l'[issue #1](https://github.com/OzakIOne/sonar/issues/1). Les réglages de lecture vivent dans le navigateur. Certains enregistrements ou casques restent trop faibles à 100 % ; l'amplification permet de pousser le volume jusqu'à 200 % via un `GainNode` Web Audio, sur activation explicite.

## Parcours

- Dans **Réglages → Lecture**, la section **Amplification du volume** indique le plafond actif : **100 %** par défaut, **200 %** une fois activée.
- Activer l'amplification porte la borne maximale du curseur de volume et des raccourcis clavier à **200 %**. Le choix survit au rechargement, ainsi que le niveau de volume choisi au-delà de 100 %.
- Désactiver l'amplification ramène le plafond à **100 %**. Si le volume courant dépassait 100 %, il est immédiatement ramené à 100 % et persisté.

## Règles et erreurs

- `HTMLAudioElement.volume` reste borné entre `0` et `1`. Dès qu'un volume supérieur à 100 % est demandé, le lecteur branche un `AudioContext`, un `MediaElementAudioSourceNode` et un `GainNode` ; le gain pilote alors toute la plage `0 %` à `200 %` (et `0` quand le son est coupé) pour éviter toute double atténuation.
- Si l'`AudioContext` est suspendu par la politique du navigateur, il est repris au démarrage ou à l'ajustement du volume.
- Si Web Audio est indisponible dans l'environnement, le lecteur ne lève pas d'erreur et plafonne la sortie élément audio à `1`.

## Hors périmètre

Égaliseur à bandes, normalisation EBU R128 (lot P3), synchronisation entre appareils et modification du contrat HTTP.
