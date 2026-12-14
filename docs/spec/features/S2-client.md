# S2 — client web

Pile actuelle : [client Sigil et Vite](../../adr/0029-client-sigil.md). Les exigences ci-dessous sont indépendantes du moteur de rendu.

Statut : **spécification rédigée, décision de layout en attente**. Aucun code de client avant que la variante soit choisie dans `docs/tickets/S2.md`.

## Objectif

Remplacer Spotify/YT Music pour l'écoute quotidienne depuis un téléphone et un desktop, et rendre la curation (tags, playlists hybrides) plus rapide que n'importe quelle app existante. Le client ne parle **qu'au contrat**.

## Socle commun aux trois prototypes

Les variantes A/B/C changent la hiérarchie de l'écran, pas les exigences. Tout ce qui suit est obligatoire quelle que soit la variante retenue.

### Authentification

- Écran de connexion si `setupRequired` ou 401 ; formulaire owner.
- Session par cookie httpOnly ; CSRF récupéré via `GET /auth/me` et envoyé sur toute mutation.
- Déconnexion explicite ; à 401, retour à l'écran de connexion sans perdre la file locale.

### Navigation et clavier

- Bibliothèque (pistes, albums, artistes), recherche, playlists, file d'attente.
- Raccourcis : `j`/`k` ou flèches pour naviguer, `Entrée` pour lire, `Espace` pour pause, `/` pour la recherche, `⌘K` pour la palette, `Échap` pour fermer.
- Focus visible, tab order complet, `aria-current` sur l'élément actif, annonces `aria-live` pour les changements de piste.

### Lecture

- `<audio>` + `MediaSession` (métadonnées, pochette, seek, précédent/suivant, position).
- Format choisi via `canPlayType` : AAC en priorité, repli Opus ; jamais WebAudio.
- File d'attente : ajout, insertion, retrait, réordonnancement ; « suivant » exploite le tri courant.
- Reprise après erreur réseau : `currentTime` conservé, nouvelle requête au même offset.
- Pas de gapless ni crossfade (impossible en PWA) — rien ne doit prétendre le contraire.

### Recherche et bibliothèque

- Recherche locale instantanée par titre/artiste/album (FTS5 côté serveur), pagination sans doublon.
- Filtres qui se composent : album, artiste, tag, tri allowlisté.
- Chaque erreur du contrat est affichée avec son `code` (pas un « une erreur est survenue »).

### Tags et playlists

- Lire les tags effectifs avec provenance (`manual`/`album`/`artist`/`import`) et héritage.
- Ajouter/retirer un tag en un geste ; palette pour taguer une sélection.
- Playlist : mode manuel par défaut, bascule auto/hybride avec règle DSL, aperçu `resolve` avant enregistrement, exclusions et pins visibles.
- Toute règle invalide affiche l'erreur `invalid_query` avec la position.

### Hors-ligne (PWA)

- Épingler playlists/albums/pistes ; téléchargement AAC 256 via `GET /download/{id}`.
- Plafond local réglable (2/5/10/20 Go) ; plafond serveur documenté.
- Sur iOS, le storage peut être purgé (ITP 7 jours) : état « à re-télécharger », pas de fausse promesse.
- File de lecture disponible hors-ligne pour les pistes épinglées.

### Réglages

- Sortie audio (format), plafond offline, scrobble (opt-in, Last.fm/ListenBrainz), thème dark-only au départ.

### Erreurs et états

- Squelettes de chargement, état vide explicite, erreur avec action de reprise.
- Aucune requête optimiste sur une mutation de playlist sans rollback visible en cas d'échec.

## Non-objectifs S2

- Mode clair, égaliseur, paroles, podcasts, partage public, CarPlay (S6+ natif), natif tout court.
- Découverte/recommandation ; l'autoplay de fin de file reste côté serveur.

## Performance

- Premier rendu utile < 1,5 s en local ; interaction carte/liste < 100 ms.
- Pas de re-render global sur chaque `timeupdate` (le temps est une valeur locale au transport).
- Bundle initial < 250 Ko gzip hors polices.

## Décision en attente

1. Variante de layout (A, B, C ou combinaison).
2. Panneau de droite par défaut : inspecteur de tags (A) ou règle de playlist (B).
3. Mobile : coquille dédiée (C) ou même console compactée (A).

Une fois ces trois points écrits dans `docs/tickets/S2.md`, l'implémentation commence par le squelette de routes et le client API typé, pas par des écrans.
