# Glossaire — sonar

Le vocabulaire est contraignant : le code, l'API, la base et les specs utilisent ces termes exactement. Un synonyme dans le code est un bug de vocabulaire.

| Terme | Identifiant code | Définition |
| --- | --- | --- |
| Bibliothèque | `library` | Pistes possédées et indexées ; une seule par serveur. |
| Arbre géré | `managed tree` | Rangement canonique `/library/<AlbumArtist>/<Year> - <Album>/<NN> <Title>.<ext>`. |
| Inbox | `inbox` | Dossier d'arrivée des téléchargements avant import, jamais lu par le client. |
| Dossier de bibliothèque | `library folder` | Dossier lu sur place, jamais écrit. |
| Piste | `track` | Fichier audio possédé et ses métadonnées. |
| Minuteur de sommeil | `sleepTimer` | Réglage local à usage unique : pause après une durée ou à la fin naturelle d'une piste, sans modifier la file. |
| Raccourci du lecteur | `playerShortcut` | Touche ou combinaison avec Alt associée à une action du lecteur. Modifiable ou désactivable par navigateur, sans toucher au contrôle visible. |
| Égaliseur | `equalizer` | Banque locale de 10 filtres biquad (32 Hz à 16 kHz, ±12 dB) activable dans les réglages de lecture. |
| Enchaînement sans coupure | `gapless` | Préchargement de la piste suivante sur une seconde platine `<audio>`, sans silence au changement. |
| Fondu enchaîné | `crossfade` | Transition (0 à 12 s) mêlant la fin d'une piste et le début de la suivante. |
| Normalisation EBU R128 | `loudnessLufs` / `loudnessPeakDb` | Intensité (LUFS) et pic vrai (dBTP) mesurés par `ffmpeg` en tâche `backfill` après le scan ([ADR-0027](adr/0027-loudness-hors-du-scan.md)), pour viser -14 LUFS sans écrêtage. |
| Chaîne de pistes | `track chain` | Pistes d'un compte que le mélange garde ensemble, dans l'ordre. |
| Favori de piste | `favorite` | Relation privée entre un compte et une piste, ni tag ni téléchargement. |
| Salon privé | `room` | Session sur invitation où deux comptes modifient une même file à venir. Seul l'hôte joue l'audio. |
| Invitation de salon | `room invitation` | Unique invitation d'un salon, liée au compte dont le nom correspond, sans tenir compte de la casse, à celui saisi par l'hôte. Elle expire au bout d'une heure ; son identifiant ne donne aucun droit. |
| Entrée de file partagée | `room queue entry` | Occurrence d'une piste dans la file d'un salon, avec un identifiant propre. |
| Version de file | `queue version` | Compteur du salon, augmenté de un à chaque modification acceptée. Une modification fondée sur une autre version est refusée avec un conflit. |
| Réservation de l'entrée suivante | `claim` | Modification versionnée réservée à l'hôte. Elle retire la première entrée de la file juste avant que l'hôte la joue sur son appareil. |
| Clé d'idempotence de salon | `Idempotency-Key` | UUIDv4 par modification voulue, propre au compte et au salon. Rejouée avec le même corps pendant 24 h, elle renvoie le même succès sans réécrire. |
| Fusion de goûts | `taste blend` | Sélection de pistes et score calculés à partir des favoris de deux comptes consentants, sans attribuer les pistes à un compte. |
| Mix hebdomadaire | `weekly mix` | Sélection privée de pistes de la bibliothèque, classée à partir des écoutes et des tags du compte pour une semaine ISO UTC. |
| Recherches récentes | `recent searches` | Dernières recherches validées en bibliothèque, gardées dans le navigateur par compte. |
| Consentement de fusion | `taste blend consent` | Accord explicite d'un compte pour une fusion donnée, distinct de toute adhésion à un salon. Chaque partie peut le révoquer ; la révocation est définitive. |
| Signal insuffisant | `insufficient_signal` | Résultat d'une fusion lorsqu'un des deux comptes a moins de cinq favoris dont la piste est disponible. Il ne contient ni score ni piste. |
| Transfert d'écoute | `playback handoff` | Reprise de la piste, de sa position et de sa file sur un autre navigateur du compte, après arrêt confirmé de la source. |
| Appareil connecté | `online player` | Lecteur du compte dont le flux d'événements est ouvert, sur n'importe quel réseau. |
| Transfert direct | `playback transfer` | Transfert d'écoute demandé par un seul des deux appareils connectés. |
| Version de contrôle | `controlVersion` | Valeur qui change quand le contrôle passe à un autre lecteur ; une confirmation fondée sur une ancienne version est refusée. |
| Album | `album` | Regroupement de pistes ; porte des tags hérités. |
| Artiste | `artist` | Créateur ; porte des tags hérités. Plusieurs artistes par piste (positions + rôle). |
| Facette | `facet` | Axe de classement typé : genre, mood, contexte, énergie, langue, époque, version, bpm, custom. Une facette n'est jamais un préfixe de nom de tag. |
| Tag | `tag` | Valeur d'une facette. Nom non unique, slug unique dans la facette. |
| Alias | `tag_alias` | Nom alternatif d'un tag, résolu à l'écriture et à la lecture, jamais stocké sur une piste. |
| Parent de tag | `tag_parents` | Lien multi-parents : les parents substituent en recherche, sans être copiés sur la piste. |
| Assertion | `assertion` | Fait « ce tag s'applique à cette cible », avec valeur optionnelle, provenance, confiance. |
| Provenance | `source` | `manual`, `auto`, `import`. Une écriture cliente est toujours `manual`. |
| Héritage | `inherited` | Résolution à la requête des assertions d'album et d'artiste sur une piste. Jamais matérialisé. |
| Précédence | `precedence` | Piste > album > artiste pour les facettes scalaires ; union pour les facettes multi-valuées. |
| Tag effectif | `effective tags` | Union (dédupliquée) des assertions piste, album, artiste, plus les parents substitués. |
| Playlist | `playlist` | Ensemble ordonné de pistes, possédé par un utilisateur. |
| Dossier de playlists | `playlist folder` | Groupe privé sans sous-dossier ; le supprimer garde ses playlists. |
| Propriétaire | `owner` | Compte unique créé au setup. Administre le serveur et gère les membres ; il ne peut être ni supprimé ni modifié par la gestion des comptes. |
| Membre | `member` | Compte créé par le propriétaire. Lit la bibliothèque et gère uniquement ses favoris, écoutes, playlists et vues. |
| Compte famille | `family account` | Compte membre du même serveur, géré dans Réglages → Famille. Pas d'inscription publique. |
| Changement de mot de passe | `password change` | Remplacement de son propre mot de passe avec l'actuel (`PATCH /auth/me`) ; garde la session courante, supprime les autres sessions, lecteurs de transfert, mot de passe Subsonic et jetons. |
| Réinitialisation du mot de passe | `password reset` | Remplacement du mot de passe d'un membre par le propriétaire ; supprime toutes les sessions du membre, ses lecteurs de transfert d'écoute et son mot de passe Subsonic. |
| Limiteur de connexion | `LoginLimiter` | Compte les échecs de connexion web et Subsonic sur 15 minutes, par compte (10) et par adresse client (30). Une tentative bloquée reçoit `429` avec `Retry-After`, ou l'erreur Subsonic 40, sans vérifier le mot de passe. |
| Proxy de confiance | `SONAR_TRUSTED_PROXIES` | Adresse ou plage dont le serveur accepte `X-Forwarded-For`. L'adresse client est la plus à droite de l'en-tête qui n'est pas un proxy de confiance ; sans proxy de confiance, l'en-tête est ignoré. |
| URL publique | `SONAR_PUBLIC_URL` | Origine `http(s)` d'accès à Sonar, prioritaire pour toute URL absolue émise (`og:url` des partages) ; sans elle, l'hôte vient de la requête, `X-Forwarded-*` seulement depuis un proxy de confiance. |
| Lecture d'administration | `admin read` | Lecture non filtrée par compte (export global, jobs, imports, demandes d'acquisition, cache), réservée au propriétaire. |
| Mode manuel | `manual` | Contenu et ordre choisis à la main. Comportement YouTube Music. |
| Mode auto | `auto` | Contenu produit par une règle, ordonné par le tri de la règle. |
| Mode hybride | `hybrid` | Règle + pins + exclusions, ordre manuel partiel. |
| Règle | `rule` | Requête DSL persistée qui pilote une playlist auto ou hybride. |
| Pin | `pin` | Piste forcée présente dans une playlist auto/hybride. |
| Exclusion | `exclusion` | Piste forcée absente, gagne sur la règle et sur un pin. |
| Geler | `freeze` | Matérialiser le contenu résolu d'une playlist auto/hybride en manuel. Irréversible sans recréation. |
| Vue sauvegardée | `saved view` | Requête DSL nommée, sans contenu matérialisé. |
| Requête | `query` | Expression DSL : filtres, tri, limite. |
| Résolution | `resolve` | Exécution d'une requête ou d'une règle, sans écriture. |
| Acquisition | `acquisition` | Téléchargement explicite d'une piste non possédée, de la recherche à l'import. |
| Demande d'acquisition | `acquisition request` | Objet d'état qui suit une acquisition. |
| Fournisseur de téléchargement | `download source` | Service musical du plugin streamrip (`qobuz`, `tidal`, `deezer`, `soundcloud`), avec sa qualité et ses identifiants. Distinct de `source`, provenance d'un tag. |
| Cache éphémère | `media cache` | Fichiers temporaires permettant d'écouter du non-possédé sans l'importer. LRU, purgé. |
| Transcodage | `transcode` | Conversion à la volée vers AAC/Opus pour le client. |
| Job | `job` | Travail asynchrone suivi (scan, acquisition, import, transcodage, backfill). |
| Scrobble | `scrobble` | Écoute déclarée à un service (Last.fm…) après franchissement du seuil serveur. |
| Recommandation | `recommendation` | Piste possédée classée par des signaux externes, jamais non possédée. |
| Amorce | `seed` | Piste possédée et écoutée, porteuse d'un identifiant MusicBrainz, dont partent les similarités. |
| Stream local | `stream` | Lecture d'une piste possédée, avec support `Range`. |
| Stream distant | `remote stream` | Lecture d'une piste non possédée via un provider, servie depuis le cache éphémère. |
| Tranche | `slice` | Lot de travail livrable et vérifiable (S1…S6). |
| Arène | `arena` | Comparaison timeboxée de deux backends derrière un contrat commun. Close le 2026-12-06 en faveur de `server-effect`. |
| Contrat | `contract` | Surface HTTP gelée (`openapi.yaml`) + sémantique du domaine. |
| Conformité | `conformance` | Suite de tests HTTP qu'un backend doit passer intégralement. |
| Porte à double sens | `two-way door` | Changement réversible sans migration ni perte de données. |
| Porte à sens unique | `one-way door` | Changement coûteux à inverser : migration, format de fichier, surface publique. Revue humaine requise. |
| Rétro | `retro` | Analyse des sessions et reviews pour corriger le système, pas que le code. |
| Lecture automatique | `autoplay` | Prolongement de la file par des morceaux similaires quand le dernier commence. Réglage client, actif par défaut. |
| Radio de collection | `collection radio` | File construite depuis quelques graines d'un album, d'un artiste, d'une playlist ou d'un filtre, entrelacées avec leurs morceaux similaires. |
| Historique | `history` | Liste des écoutes (`Play`) du compte, groupées par jour local, un morceau par jour. |
| Collection hors-ligne | `offline collection` | Album ou playlist dont tous les morceaux sont gardés dans le cache du navigateur. |
| Récapitulatif annuel | `year recap` | Bilan d'une année d'écoute du compte (minutes, top morceaux et artistes, genre, mois record), calculé côté client et exportable en image 9:16. |
| Surface Subsonic | `subsonic` | Protocole tiers `/rest/*` (Subsonic + OpenSubsonic) servi pour les clients natifs, hors du contrat `/api/v1`. |
| Mot de passe Subsonic | `subsonic password` | Secret aléatoire propre à un compte, généré dans Réglages et affiché une fois, qui authentifie un client Subsonic (`t`+`s`, `p` ou `apiKey`). Distinct du mot de passe de connexion. |
| Étoile d'album, étoile d'artiste | `album star`, `artist star` | Favori d'un album ou d'un artiste, posé par un compte dans l'interface web ou un client Subsonic (`star`). Distinct du favori de piste. |
| Note | `rating` | Valeur de 1 à 5 donnée par un compte à une piste, un album ou un artiste ([S29](spec/features/S29-notes-et-favoris.md)). Privée au compte. |
| File sauvegardée | `play queue` | Dernière file de lecture enregistrée par un client Subsonic pour un compte (pistes, piste courante, position), reprise par un autre client. |
| Signet | `bookmark` | Position enregistrée par un compte dans une piste depuis un client Subsonic, avec un commentaire facultatif. |
| Radio internet | `internet radio station` | Adresse de flux radio partagée par le serveur, gérée par le propriétaire et lue directement par les clients Subsonic. |
| Lecture en cours | `now playing` | Piste annoncée par un client Subsonic (`scrobble` sans soumission), gardée en mémoire jusqu'à la fin prévue de la piste, visible du seul compte qui écoute. |
| Inventaire Subsonic | `subsonic inventory` | Tableau du contrat Subsonic qui donne à chaque méthode un statut : implémentée, vide ou refusée avec un code. Un test le compare aux méthodes servies. |
| Préchargement à l'avance | `preloadAhead` | Fenêtre des pistes suivantes — seuils en pistes ou minutes — dont les octets audio sont gardés localement. Réglage client, `0` le désactive. |
| Cache de préchargement | `preload cache` | Cache éphémère et borné (`sonar-preload-v1`) alimenté par le préchargement. Distinct du Hors-ligne, jamais listé, purgé à la déconnexion. |
| Bascule hors-ligne | `offline failover` | Passage automatique de la lecture aux octets locaux (Hors-ligne ou préchargement) quand le réseau tombe, avec bouclage de la piste courante si aucune piste suivante n'est locale. |
| Machine d'état | `state machine` | Graphe fini d'états et de transitions qui possède un flux concurrent : minuteurs, annulation, protocole multi-étapes. Réservée aux flux qui ont au moins deux de ces traits, jamais à un booléen. |
| Acteur | `actor` | Instance vivante d'une machine, dont la durée de vie appartient au scope Effect qui l'a démarrée. Reçoit des événements par une boîte aux lettres ordonnée et publie des snapshots. |
| Hôte d'acteurs | `actor host` | Scope Effect qui fournit aux acteurs leur `Clock`, leurs services et leurs ressources, et qui les arrête à sa fermeture. Un acteur démarré hors de cet hôte reste en statut `error`. |
