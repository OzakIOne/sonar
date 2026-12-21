# Spec — P7 : gains rapides d'écoute (S11)

Statut : livré par S11-001 à S11-005.

## Objectif

Combler les écarts que l'on remarque tout de suite en venant de Spotify ou de YouTube Music, sans toucher au contrat HTTP. Chaque fonctionnalité compose des routes déjà gelées (`/tracks/{id}/similar`, `/scrobbles`, `/tracks/{id}`, `/playlists/{id}/items`) et vit entièrement dans le client web. Toutes les décisions sont des portes à double sens : aucune migration, aucun format de fichier nouveau hors d'une clé `localStorage`.

Le lot passe avant P5 (Social) dans l'ordre de l'épique.

## 1. Lecture automatique en fin de file (S11-001)

### User story

En tant qu'auditeur, quand ma file arrive à son dernier morceau, je veux que la musique continue avec des morceaux proches, comme l'autoplay de Spotify et de YouTube Music.

### Règles métier

- Réglage **Lecture → Lecture automatique**, activé par défaut, persisté dans `localStorage` (`sonar.player.autoplay`, absent ou `true` = activé, `false` = désactivé).
- Déclenchement : dès que le morceau courant est le dernier de l'ordre de lecture, que la lecture est en cours, que la répétition est `off`, que le minuteur de sommeil n'est pas en mode « fin de piste » et que la piste ne vient pas de la page Hors-ligne.
- Le client appelle `GET /api/v1/tracks/{trackId}/similar?limit=20` sur le morceau courant, retire les morceaux déjà présents dans la file et ajoute au plus **10** morceaux en fin de file.
- Si la graine ne renvoie aucun morceau nouveau, le client essaie au plus 3 autres graines prises parmi les derniers morceaux de la file, du plus récent au plus ancien.
- Au plus une demande en vol. Une tentative ne se répète pas tant que la file (contenu et dernier morceau) n'a pas changé ; une file remplacée, même identique, autorise une nouvelle tentative.
- Après la réponse, toutes les conditions de déclenchement sont revérifiées : si la répétition, le minuteur, la pause, le réglage ou le dernier morceau ont changé pendant la demande, rien n'est ajouté.
- L'ajout se fait tôt (au début du dernier morceau), donc le préchargement gapless et le crossfade continuent de fonctionner.
- Échec réseau ou aucun candidat : la lecture s'arrête en fin de file comme avant, sans toast.

### Hors périmètre

- Marquer visuellement les morceaux ajoutés par l'autoplay dans la file.
- Recommandations externes.

## 2. Radio depuis un artiste, un album, une playlist ou un filtre de bibliothèque (S11-002)

### User story

En tant qu'auditeur, je veux lancer une radio depuis un album, un artiste, une playlist, ou depuis la bibliothèque filtrée par tag, pas seulement depuis un morceau.

### Règles métier

- Action **Lancer la radio** dans le menu « Plus » des en-têtes d'album, d'artiste et de bibliothèque (`CollectionActions`) et dans le menu de la playlist.
- Graines : jusqu'à 3 morceaux de la collection, tirés au hasard. Le client appelle `/similar?limit=20` pour chaque graine.
- File : morceaux de la collection (jusqu'à 5, mélangés) entrelacés avec les similaires fusionnés par tourniquet, sans doublon, plafonnée à **40** morceaux. Le premier morceau est une graine.
- Toast de confirmation avec le nombre de morceaux ; si aucune similarité n'existe, la file contient les morceaux de la collection mélangés et un toast le signale. Si toutes les demandes de similarité échouent, rien ne change et le toast d'échec s'affiche.
- La collection est celle affichée : 200 premiers éléments d'une playlist, pages déjà chargées de la bibliothèque.
- Si le mode aléatoire du lecteur est actif, l'ordre de la radio est mélangé comme toute nouvelle file.
- La lecture automatique prend ensuite le relais en fin de file.

### Hors périmètre

- Radio par tag depuis la page Tags (la bibliothèque filtrée par tag couvre le cas).

## 3. Historique d'écoute (S11-003)

### User story

En tant qu'auditeur, je veux retrouver ce que j'ai écouté, jour par jour, et relancer un morceau.

### Règles métier

- Route `/history`, entrée **Historique** dans la barre latérale (groupe de départ, sous File d'attente) et dans la palette de commandes.
- Source : `GET /api/v1/scrobbles?sort=-playedAt` par pages de 50 (`Query.InfiniteService`, bouton **Charger plus**). Les morceaux sont hydratés par `GET /api/v1/tracks/{id}`, avec un cache par identifiant (`Cache` Effect) et une concurrence bornée à 6.
- Les libellés « Aujourd'hui » et « Hier » se calculent à l'heure du chargement de la première page.
- Les raccourcis `j`/`k` de liste ne s'appliquent pas à cette page (plusieurs listes) ; les flèches restent actives dans chaque jour.
- Regroupement par jour local (« Aujourd'hui », « Hier », puis date longue). Dans un jour, un morceau apparaît une fois, à sa dernière écoute.
- Chaque jour rend une liste de morceaux standard (`TrackList`) : lecture, menu, radio, hors-ligne, ajout à une playlist.
- Morceau supprimé ou introuvable (`404`) : l'écoute est ignorée. Toute autre erreur fait échouer la page, qui propose de réessayer.
- État vide : message dédié avec un lien vers la bibliothèque.

### Hors périmètre

- Effacer l'historique ou une écoute (pas de route `DELETE /scrobbles`).
- Embarquer la piste dans `Play` côté serveur : amélioration de contrat notée pour plus tard.

## 4. Garder une collection hors-ligne (S11-004)

### User story

En tant qu'auditeur mobile, je veux garder un album ou une playlist entière hors-ligne en un clic.

### Règles métier

- Action **Garder hors-ligne** dans le menu « Plus » de l'album et dans le menu de la playlist ; elle devient **Retirer du hors-ligne** quand tous les morceaux de la collection sont déjà gardés.
- Les morceaux manquants se téléchargent l'un après l'autre (un seul flux à la fois, pour ménager le quota et le réseau). Pendant la série, l'action affiche **Téléchargement…** et reste désactivée.
- La collection est celle affichée : 200 premiers éléments d'une playlist.
- Toast de fin : nombre de morceaux gardés, et nombre d'échecs le cas échéant. Un cache verrouillé (`OfflineLockedError`, après déconnexion) arrête la série ; un échec de téléchargement isolé est compté et la série continue.
- Retirer supprime du cache tous les morceaux de la collection.

### Hors périmètre

- Synchronisation automatique d'une playlist qui change.

## 5. Ajouter à une playlist depuis la barre de lecture (S11-005)

### User story

En tant qu'auditeur, je veux ranger le morceau en cours dans une playlist sans quitter ce que je fais (Quick Access de YTMDesktop).

### Règles métier

- Bouton **Ajouter à une playlist** à côté du favori dans la barre de lecture ; il ouvre le même dialogue que le menu des morceaux (playlists non gelées, création d'une nouvelle playlist manuelle).
- Playlist à règle : l'ajout se fait en épingle (`origin: pin`), comme depuis une liste de morceaux.
- Toast de succès ou d'échec avec le nom de la playlist.
- Le bouton n'existe qu'avec un morceau courant. Le dialogue ajoute le morceau courant **au moment de l'ouverture**, même si la lecture avance pendant le choix.

## Erreurs attendues

- `401` sur l'une des routes appelées : la session expirée suit le parcours existant de reconnexion.
- `404` sur une piste d'historique : l'écoute est ignorée.
- Cache hors-ligne verrouillé : la série s'arrête et le toast d'échec s'affiche.

## Vérification

```bash
pnpm lint && pnpm lint:effect && pnpm typecheck && pnpm test && pnpm fmt:check && pnpm conformance
pnpm exec playwright test apps/web/e2e/quick-wins.spec.ts
```
