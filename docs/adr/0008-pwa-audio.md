# ADR-0008 — PWA audio : `<audio>` + MediaSession, jamais WebAudio

Statut : accepté (2026-11-27)

## Contexte

Cible initiale : PWA (pas d'app native). Contraintes réelles : iOS ne permet l'audio d'arrière-plan que pour un élément média ; WebAudio est coupé dès que l'app quitte le premier plan. Pas de MSE sur iPhone. ITP supprime le storage script-writable après 7 jours sans interaction. Pas de gapless ni de crossfade spécifiés pour un élément média.

## Décision

Lecture via `<audio>` + MediaSession (titre, artiste, pochette, seek, next/prev). Aucun moteur WebAudio pour la lecture. Offline = AAC 256 téléchargé et stocké en Cache API/OPFS, best-effort, avec re-téléchargement à la demande. Gapless, crossfade et CarPlay sont hors périmètre PWA ; CarPlay exige une app iOS native et l'entitlement Apple (S6+).

## Conséquences

- La lecture d'arrière-plan fonctionne sur iPhone comme sur Android.
- Les transitions entre pistes auront un trou : assumé, documenté, pas un bug à corriger en PWA.
- L'offline iOS n'est pas garanti : l'UI doit dire « re-télécharger » plutôt que « disponible hors ligne ».
- Le backend sert de l'AAC (iOS) et de l'Opus (Android) ; l'original reste la source.
