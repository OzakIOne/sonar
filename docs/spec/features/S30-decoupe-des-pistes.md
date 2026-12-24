# S30. Couper le début ou la fin d'une piste

Statut : spécifié le 24 décembre 2026. Décision : [ADR-0036](../../adr/0036-bornes-de-lecture-non-destructives.md). Tickets : [S30-001](../../tickets/S30-001-bornes-serveur.md), [S30-002](../../tickets/S30-002-editeur-de-bornes-web.md), [S30-003](../../tickets/S30-003-yt-dlp-plage-et-sponsorblock.md).

## Parcours

- Propriétaire du serveur, j'ouvre **Couper** sur une piste. Je vois sa forme d'onde entière et deux poignées. Je les glisse, ou je tape les secondes à retirer au début et à la fin, et j'écoute les deux jonctions avant d'enregistrer.
- Une fois enregistrée, la piste se joue coupée partout : web, Subsonic, mix, file d'attente. Sa durée affichée est la durée coupée.
- **Rétablir** efface les bornes ; le fichier n'a jamais changé.
- Dans le panneau yt-dlp, je donne un début et une fin optionnels pour une vidéo seule, ou je coche **Retirer les parties non musicales** (SponsorBlock). Le fichier arrive déjà coupé dans l'inbox.

## Bornes

- `PATCH /api/v1/tracks/{trackId}/trim` reçoit `startMs` et `endMs`, chacun entier ou `null`. `null` retire la borne ; les deux à `null` rétablissent la piste.
- `Track` gagne `trim` (`{ startMs, endMs }` ou `null`) et `sourceDurationMs`. `durationMs` devient la durée coupée.
- Règles : `0 ≤ startMs < endMs ≤ sourceDurationMs`, et il reste au moins une seconde d'audio.
- Erreurs : `401` sans session ; `403 forbidden` hors propriétaire ou sans jeton CSRF ; `404 not_found` ; `422 invalid_body` borne hors de la piste, ordre inversé ou moins d'une seconde restante.
- Le stream d'une piste coupée sort de ffmpeg et passe par le cache de transcodage ; l'etag inclut les bornes, et `Range` fonctionne sur le fichier en cache.
- L'export de la bibliothèque et le `download` Subsonic rendent le fichier intact.
- Un scan qui voit changer le `content_hash` efface les bornes.

## Forme d'onde

- `GET /api/v1/tracks/{trackId}/waveform` rend `{ sourceDurationMs, peaks }` : 1 000 valeurs entre 0 et 1 sur la durée entière du fichier, bornes ignorées.
- Le calcul se fait une fois par `content_hash`, avec ffmpeg, et va dans le cache média. Réservé au propriétaire, comme l'écriture.

## yt-dlp

- `download` accepte `sectionStart` et `sectionEnd` (secondes, optionnels) et `removeNonMusic` (booléen). `config` gagne `removeNonMusic`, désactivé par défaut.
- Une plage avec `playlist: true` est refusée avec `invalid_input` ; le panneau grise les deux champs quand la playlist est cochée.
- `removeNonMusic` retire les segments SponsorBlock `music_offtopic`. Une vidéo sans segment connu arrive entière, sans erreur. Le panneau dit que l'identifiant de la vidéo part chez SponsorBlock.

## Hors périmètre

Couper au milieu d'une piste, découper un fichier en plusieurs pistes, fondus d'entrée et de sortie, bornes propres à chaque compte, upload de fichiers par le navigateur, nouvelle mesure de la loudness sur l'audio coupé.
