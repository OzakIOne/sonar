# sonar — ce que l'application fait réellement

Document de comportement, pas de promesse marketing. Il décrit ce qu'un utilisateur voit et ce que le serveur accepte, avec les limites constatées.

## Le produit

sonar est un serveur musical auto-hébergé pour une personne (puis sa famille). On y possède sa bibliothèque, on la tague plus finement qu'ailleurs, et on compose des playlists qui combinent règles et exceptions. Les fichiers restent sur le disque ; la base décrit les métadonnées riches.

![Bibliothèque](screens/library.png)

## Accueil

![Accueil](screens/home.png)

La page d'accueil rassemble la bibliothèque en rayons horizontaux : « Réécouter » (pistes récentes issues des écoutes), « De votre bibliothèque » (playlists), « Nouveautés » (albums récents) et « Vos artistes ». Une barre de recherche mène à la bibliothèque filtrée, et les tag de contexte/mood deviennent des raccourcis vers la bibliothèque filtrée. Aucune recommandation opaque : uniquement ce qui existe déjà dans la bibliothèque.

## Bibliothèque

- Le scan importe les fichiers par **hardlink** dans l'arbre géré : aucun octet audio dupliqué, la source peut rester où elle est.
- Chaque piste importée connaît son format, sa durée, son album, ses artistes, son ISRC/MBID quand ils existent, et son emplacement.
- Le scan est incrémental : les fichiers disparus passent `missing`, les nouveaux apparaissent. Un scan interrompu est marqué `failed/interrupted` au redémarrage.
- Un propriétaire peut [relier un autre serveur Sonar](spec/features/S27-federation.md) : sa musique apparaît et se lit ici tant qu'il est allumé, puis se masque en gardant ses tags et sa place dans les playlists. Un fichier présent des deux côtés n'apparaît qu'une fois. Tags, playlists et favoris ne sont pas partagés entre serveurs.
- 10 000 pistes : scan froid ~8,5 s, chaud ~0,5 s (machine de développement, disque local).

## Lecture

- Le serveur sert le fichier avec `Range`, `ETag`, `HEAD` et `304` ; les réponses 206/416 sont testées.
- Les formats non supportés par le navigateur sont transcodés en **AAC** (priorité) ou **Opus** dans un cache LRU borné.
- Le client utilise `<audio>` (avec double platine paresseuse pour les transitions) et **MediaSession** : titre, artiste, pochette, pause/play, précédent/suivant — y compris les boutons du casque et de l'écran verrouillé.
- Une piste, un album ou un artiste se [note de 1 à 5 et se met en favori](spec/features/S29-notes-et-favoris.md) ; la note d'une piste sert aux règles (`rating>=4`), au mix de la semaine, aux recommandations et aux pistes similaires.
- Le bouton **Favori** du lecteur enregistre ou retire la piste pour le compte connecté. `special:favorite` retrouve ces pistes dans les requêtes. L'inventaire des règles `special:downloaded` et l'essai de restauration avant mise en service sont dans le [relevé](favorites-upgrade-check.md).
- Dans **Réglages → Lecture**, le [minuteur de sommeil](spec/features/P1-sleep-timer.md) met la lecture en pause après une durée ou à la prochaine fin naturelle. Il ne vide pas la file.
- Les [notifications de changement de piste](spec/features/P1-track-notifications.md) s'activent sur demande explicite dans ces mêmes réglages (silencieuses, refusables, remplacées d'une piste à l'autre).
- L'[amplification du volume](spec/features/P1-volume-boost.md) étend le plafond de 100 % à 200 % via un `GainNode` Web Audio et se rabat à 100 % dès sa désactivation.
- L'[égaliseur graphique 10 bandes](spec/features/P3-equalizer.md) (32 Hz à 16 kHz, ±12 dB, préréglages intégrés et profils sauvegardés) s'active à la demande via `BiquadFilterNode` Web Audio.
- L'[enchaînement sans coupure (gapless) et le fondu enchaîné (crossfade, 0 à 12 s)](spec/features/P3-gapless-crossfade.md) préchargent la piste suivante sur une seconde platine `<audio>` (voir [ADR-0016](adr/0016-web-audio-dsp-and-dual-deck.md)).
- La [normalisation EBU R128](spec/features/P3-loudness-normalization.md) mesure `loudness_lufs` et `loudness_peak_db` par `ffmpeg` dans une tâche `backfill` qui suit le scan ([ADR-0027](adr/0027-loudness-hors-du-scan.md)), et aligne la lecture vers `-14 LUFS` sans écrêtage quand l'option est activée. La bibliothèque est utilisable avant la fin de cette mesure.
- Les [paroles synchronisées](spec/features/P2-synced-lyrics.md) s'affichent dans un panneau latéral ouvrable depuis la barre de lecture (fichiers `.lrc` locaux prioritaires, puis **LRCLIB** documenté).
- La [file d'attente](spec/features/P2-queue-reorder.md) supporte les insertions (**Lire ensuite**, **Ajouter à la file**), le déplacement au clavier (`Alt+↑`/`Alt+↓`) et le glisser-déposer sur les morceaux à venir.
- La [radio et les pistes similaires](spec/features/P2-similar-radio.md) classent les pistes par tags effectifs partagés, co-occurrence en playlists et artistes communs. **Lancer la radio** existe aussi sur un album, un artiste, une playlist et la bibliothèque filtrée (par exemple par tag) : quelques morceaux de la collection entrelacés avec leurs similaires, 40 morceaux au plus ([P7](spec/features/P7-quick-wins.md)).
- La **lecture automatique** (Réglages → Lecture, activée par défaut) ajoute jusqu'à 10 morceaux similaires dès que le dernier morceau de la file commence. Elle se tait avec la répétition, le minuteur « fin de piste » et la lecture depuis la page Hors-ligne.
- Le bouton **Ajouter à une playlist** de la barre de lecture range le morceau en cours (celui de l'ouverture du dialogue) dans une playlist existante ou nouvelle.
- Les [jetons d'API personnels](spec/features/S32-jetons-api.md) ouvrent la bibliothèque, les tags et les playlists à un script ou à une autre application, en lecture, en écriture ou en accès complet ([guide](api.md)). Un [journal et des alertes](spec/features/S36-securite-des-jetons.md) montrent ce qu'ils font de sensible.
- Les [liens de partage public](spec/features/P2-public-shares.md) (titre, album, playlist) servent une page HTML publique (`/share/{token}`) avec métadonnées Open Graph, révocable à tout moment.
- Le [transfert d'écoute confirmé entre appareils](spec/features/P4-device-handoff.md) (voir [ADR-0015](adr/0015-confirm-device-handoff.md)) permet de proposer sa lecture depuis le panneau **Appareils**, de la reprendre sur un autre appareil après arrêt effectif de la source, puis de piloter la destination en mode télécommande via SSE (`/api/v1/playback/events`). Le panneau liste aussi les appareils connectés au compte, sur n'importe quel réseau, et leur prend ou leur envoie la lecture en un geste ([ADR-0033](adr/0033-presence-et-transfert-direct.md)).
- Les [raccourcis du lecteur](spec/features/P1-player-shortcuts.md) peuvent être modifiés ou désactivés dans ces mêmes réglages. L'aide et la palette affichent les touches actives. Les choix restent dans le navigateur.

## Page artiste et nouvelles sorties

- La [page d'un artiste](spec/features/P9-artist-page.md) montre ses albums, morceaux, durée totale et les écoutes du compte, ses morceaux les plus écoutés par ce compte, sa discographie par type (albums, singles et EP, compilations, « apparaît sur ») et des artistes proches tirés des tags partagés et des jours d'écoute communs. Rien ne vient d'un service externe.
- **Suivre** un artiste est propre au compte. Avec Lidarr configuré, le suivi du propriétaire ajoute l'artiste à Lidarr sans surveiller ni chercher aucun album ; un membre ne modifie pas Lidarr. Les sorties récentes et à venir viennent de MusicBrainz, sans Lidarr ([P9](spec/features/P9-artist-follow.md)).
- La page **Nouvelles sorties** (`/releases`, raccourci `g n`) liste les sorties récentes et à venir des artistes suivis, d'après le calendrier Lidarr. Une sortie possédée mène à l'album, une autre propose **Demander** (acquisition existante, propriétaire seulement). Sans Lidarr, la page le dit et liste les artistes suivis.

## Historique

- La page **Historique** (`/history`, raccourci `g e`) liste les écoutes du compte, groupées par jour local (« Aujourd'hui », « Hier », puis la date), un morceau par jour, par pages de 50.
- Une écoute dont le morceau a disparu (`404`) est ignorée ; toute autre erreur propose de réessayer.
- Pas d'effacement de l'historique : le contrat n'expose pas de `DELETE /scrobbles`.

## Recherche, tri, filtres

- Recherche insensible à la casse et aux accents sur titres, artistes et albums.
- Filtres composables côté serveur : texte, album, artiste, tag, tri allowlisté (titre, artiste, album, ajout, date de sortie, durée, écoutes), pagination stable.
- Le client ne filtre jamais lui-même : il envoie les paramètres et affiche la réponse.

## Tags

![Tags d'album](screens/album-tags.png)

- Neuf facettes typées : genre, mood, contexte, énergie, langue, époque, version, bpm, custom.
- Un tag peut avoir des **alias** (résolus en recherche) et des **parents multiples** (substitution transitive). Un cycle de parents est refusé avec `409 parent_cycle`.
- Les assertions se posent sur une piste, un album ou un artiste, avec provenance `manual`, `auto` ou `import` et une confiance.
- À la lecture : les valeurs scalaires suivent la précédence piste > album > artiste ; les facettes multiples font l'union. Chaque assertion héritée indique sa source.
- Un tag « Rap FR » parent de « Rap » rend une recherche `genre:rap` trouvant les pistes rap-fr sans dupliquer les tags.
- L'édition remplace uniquement les assertions **manuelles** ; `auto` et `import` ne sont jamais écrasés par l'UI.

## Playlists

![Panneau règle](screens/playlist-rule.png)

- Trois modes : **manuelle** (ordre stocké), **automatique** (règle DSL), **hybride** (règle + pins + exclusions).
- Dans une playlist manuelle, les [boutons Monter et Descendre](spec/features/P2-playlist-order.md) déplacent une piste. Après confirmation du serveur, la lecture et le rechargement suivent le nouvel ordre.
- Le panneau de droite édite la règle : mode, DSL, exemples, aperçu de résolution non enregistré, pins et exclusions listés et retirables.
- Une règle invalide renvoie `422 invalid_query` avec le détail ; un pin et une exclusion sur la même piste renvoient `409 conflicting_item`.
- **Geler** matérialise le contenu en mode manuel : la règle disparaît, le contenu reste. Irréversible, signalé dans l'UI.

## Découverte et acquisition

- **Recommandé pour toi** classe des morceaux de la bibliothèque selon les écoutes de la communauté ListenBrainz : le filtrage collaboratif du compte lié, puis les similarités calculées à partir de vos morceaux les plus écoutés. Chaque ligne dit d'où vient la proposition, la sélection se lit ou s'enregistre en playlist, et rien d'absent de la bibliothèque n'y apparaît.
- Recherche distante explicite ; **rien n'est téléchargé sans clic**.
- Une demande passe par `queued → resolving → downloading → importing → done/failed/canceled`, avec un job suivi et une annulation coopérative.
- Un morceau déjà possédé répond `200 duplicate` avec la piste existante, sans second téléchargement.
- `Idempotency-Key` rejoue la même réponse pour la même demande.
- Le cache éphémère sert les fichiers non possédés (Range, ETag) et se purge ; il n'entre jamais dans la bibliothèque.
- Deux providers branchés dans la file : `local` (manifeste de développement) et `lidarr` quand il est configuré. Qobuz, Deezer et YouTube restent des interfaces **non branchées** faute de credentials et répondent `503 provider_unavailable`.
- Le plugin streamrip (Qobuz, Tidal, Deezer, SoundCloud) télécharge hors de cette file, dans le `downloadsFolder` de sa configuration ; la file d'acquisition ne suit pas ces téléchargements.

## Hors-ligne

![Hors-ligne](screens/offline.png)

- **Garder hors-ligne** télécharge la piste dans le cache du navigateur. Sur un album ou une playlist, l'action du menu télécharge les morceaux manquants un par un (**Téléchargement…** pendant la série), puis devient **Retirer du hors-ligne** quand tout est gardé.
- **Précharger la suite** (Réglages → Lecture) garde de l'avance dans un cache séparé, trois pistes par défaut, réglable de 0 à 10 pistes ou de 0 à 60 minutes. La piste suivante démarre sans requête réseau. Ce cache n'apparaît ni dans la page **Hors-ligne** ni dans l'espace utilisé, et il est purgé à la déconnexion.
- Quand le réseau tombe, la piste en cours continue sur les octets déjà présents. Une piste suivante locale enchaîne sans serveur ; sinon le lecteur boucle la piste courante et affiche la bannière **Hors ligne** avec **Réessayer**. Au retour du réseau, la lecture reprend son cours sans action.
- La page **Hors-ligne** montre l'espace utilisé et le quota. Elle permet de lire ou de retirer une piste. La lecture depuis cette page utilise le cache local, sans repli sur le réseau.
- La déconnexion explicite verrouille la lecture des téléchargements sans effacer le cache. Pour la déverrouiller, reconnectez le même compte. Le stockage reste partagé dans le profil du navigateur.
- Le navigateur peut purger le cache, y compris sur iOS. Si les octets ont disparu, retéléchargez la piste.
- Le service worker précache le client au build. Un test Chromium vérifie que le son avance après un téléchargement, une coupure réseau et un rechargement.

![Démarrage hors-ligne](screens/pwa-offline.png)

## Scrobble

- Opt-in par utilisateur. Seuil : 50 % de la durée ou 4 minutes, au plus tôt.
- Le play est toujours enregistré ; sous le seuil, la réponse est `422 below_threshold`.
- [Libre.fm, Rocksky, Maloja, Koito et les serveurs compatibles ListenBrainz](spec/features/S28-scrobblers-par-plugin.md) se connectent dans les réglages, par un plugin fourni.
- Last.fm et ListenBrainz : outbox persistante, livraison détachée, signature Last.fm MD5, retry, `scrobbled=true` seulement après succès.
- Les tokens sont chiffrés AES-256-GCM côté serveur et ne sont jamais renvoyés au client.

## Import et export

- Import YouTube Music depuis un export JSON : résolution ISRC puis titre+artiste ; le rapport liste les non-résolus (`not_found`, `ambiguous_match`).
- Export JSON complet : facettes, tags (alias, parents), pistes, assertions avec provenance et confiance, playlists (règle incluse) et vues.
- Disponible en CLI (`db:export`) et par HTTP (`GET /library/export`), avec bouton de téléchargement dans les réglages.
- Pas d'importeur inverse à ce jour.

## Comptes et sécurité

- Un compte owner, mot de passe scrypt, sessions cookie httpOnly, CSRF sur toute mutation.
- Destiné à un accès Tailscale-only : le conteneur publie uniquement `127.0.0.1`, aucune IP publique.
- Les clés Last.fm restent côté serveur ; les tokens utilisateur sont chiffrés au repos.

## Limites connues

- La file d'acquisition ne branche que `local` et `lidarr`. Qobuz, Deezer et YouTube répondent `503 provider_unavailable` ; le plugin streamrip couvre Qobuz, Tidal, Deezer et SoundCloud, mais hors file et sans job suivi par sonar.
- Pas d'import réseau YouTube Music (export uniquement), pas d'importeur d'export sonar.
- Démarrage hors-ligne et lecture épinglée testés en production ; la navigation vers toutes les pages hors-ligne dépend des chunks visités auparavant.
- Retirer un pin supprime toutes les lignes de cette piste dans la playlist.
- Cinq onglets mobiles seulement ; le reste passe par les réglages.
- Radio et hors-ligne d'une playlist portent sur ses 200 premiers éléments ; la radio de la bibliothèque, sur les pages déjà chargées.
