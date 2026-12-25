# ADR-0018. Une surface de compatibilité Subsonic pour les clients natifs

Statut : accepté le 6 décembre 2026 (revue humaine validée : migrations `9_subsonic_credentials` et `10_subsonic_state`, confidentialité `getNowPlaying` par compte sans `averageRating`, infos artiste/album 100 % locales sans appel sortant Last.fm). Implémenté sur `main` ([#3](https://github.com/OzakIOne/sonar/issues/3)).

## Contexte

Les clients natifs (Symfonium, Feishin, Substreamer, DSub, play:Sub) parlent l'API Subsonic, étendue par [OpenSubsonic](https://opensubsonic.github.io/). Sonar n'expose que `/api/v1`, que ces clients ignorent. Navidrome, socle du backend Go (ADR-0003), expose déjà Subsonic : la compatibilité est une attente du domaine, pas une fonction annexe.

Subsonic authentifie chaque requête par des paramètres d'URL : `u` + `p` (mot de passe en clair ou `enc:` hexadécimal), ou `u` + `t` + `s` avec `t = md5(motDePasse + s)`. Le jeton exige que le serveur connaisse le mot de passe en clair. Sonar ne stocke que des hachés scrypt (ADR-0009) : le jeton est impossible avec le mot de passe de connexion. OpenSubsonic ajoute `apiKey` (extension `apiKeyAuthentication`), qui remplace `u`.

`SONAR_API_TOKEN` est un jeton d'automatisation unique, sans compte, réservé aux mutations propriétaire à la date de cette décision. Il n'existait pas de jeton d'API par compte ; [ADR-0040](0040-jetons-api-personnels.md) en a ajouté depuis et a ouvert `SONAR_API_TOKEN` à toute l'API, sans effet sur `/rest`.

## Décision

### Surface

- La surface vit sous `/rest/<méthode>`, avec ou sans suffixe `.view`, en `GET` et en `POST` `application/x-www-form-urlencoded` (extension `formPost`). Les paramètres d'URL et du corps se cumulent.
- Réponse XML (`xmlns="http://subsonic.org/restapi"`) par défaut, JSON avec `f=json`. `f=jsonp` est refusé (code 0) : il exécuterait du JavaScript choisi par l'appelant.
- L'enveloppe porte `status`, `version="1.16.1"`, `type="sonar"`, `serverVersion` (version du serveur) et `openSubsonic=true`. Une erreur Subsonic répond en HTTP 200 avec l'enveloppe `status="failed"`, comme le protocole l'exige, y compris pour `stream`, `download` et `getCoverArt`.
- Cette surface est un protocole tiers, pas une partie du contrat Sonar. Elle n'entre pas dans `openapi.yaml` ; elle est documentée dans `docs/spec/contract/subsonic.md` et couverte par un bloc de la suite de conformité. `/api/v1` ne change pas de comportement.
- Les identifiants Subsonic sont les UUID Sonar, sans préfixe. `getMusicDirectory` distingue artiste et album par recherche, les UUID v7 étant uniques entre tables. L'unique dossier musical a l'identifiant `1`.

### Mot de passe Subsonic

- Chaque compte peut générer un **mot de passe Subsonic** dans Réglages. Il est aléatoire (18 octets, base64url, 24 caractères), affiché une seule fois à la génération, régénérable et révocable. `/api/v1/settings/subsonic` (`GET`, `PUT`, `DELETE`) le gère ; ces routes entrent dans le contrat.
- Stockage dans `subsonic_credentials (user_id, password_enc, api_key_hash, created_at)`, une ligne par compte au plus :
  - `password_enc` : AES-256-GCM, IV aléatoire de 12 octets, `user_id` en données associées (une ligne copiée vers un autre compte ne se déchiffre pas), format `iv:tag:données` en base64. La clé vient de HKDF-SHA256(`SONAR_SECRET`, sel `sonar-subsonic`, info `password-encryption`). Le chiffrement réversible est nécessaire pour vérifier `t = md5(motDePasse + s)`.
  - `api_key_hash` : HMAC-SHA256 hexadécimal du mot de passe, clé HKDF (info `api-key-index`), index unique. Il retrouve le compte d'un `apiKey` sans parcourir les lignes ; le mot de passe déchiffré est ensuite comparé en temps constant.
- Le mot de passe Subsonic sert aussi de clé `apiKey`. Une seule valeur à copier dans le client ; la révoquer coupe les trois modes.

### Authentification d'une requête `/rest`

| Paramètres | Vérification | Échec |
| --- | --- | --- |
| `apiKey` sans `u` | HMAC du `apiKey` comparé à `api_key_hash` | 44 |
| `apiKey` avec `u` | refusé | 43 |
| `u` + `t` + `s` | `md5(motDePasseSubsonic + s)` comparé en temps constant à `t` | 40 |
| `u` + `p` (clair ou `enc:`) | mot de passe Subsonic en temps constant, puis haché scrypt de connexion | 40 |
| `u` seul, `t` sans `s`, ou rien | paramètre manquant | 10 |
| `t` et `p` ensemble | conflit | 43 |

- Les échecs `u`+`p` et `u`+`t`+`s` passent par le même limiteur que la connexion ([ADR-0009](0009-auth.md#limite-des-connexions-5-décembre-2026)) : 10 échecs par 15 minutes avec la clé `subsonic:<ip>:<u>`, et 30 échecs par adresse partagés avec la connexion web. Au-delà, l'erreur 40 porte le message « Too many failed attempts » sans vérifier les identifiants. Un nom inconnu paie quand même un calcul scrypt, pour ne pas révéler les comptes existants. Quand la table du limiteur déborde, les clés ayant le moins d'échecs partent d'abord.
- Les échecs `apiKey` ne sont pas limités : la clé porte 144 bits aléatoires, et un compteur commun à toutes les clés (plusieurs clients peuvent partager une adresse) permettrait de bloquer tous les clients par dix requêtes.
- Derrière un reverse proxy, l'adresse du client se lit dans `X-Forwarded-For` seulement si la connexion vient d'un proxy listé dans `SONAR_TRUSTED_PROXIES`, comme pour la connexion web ([ADR-0009](0009-auth.md#adresse-client-derrière-un-proxy)).
- Une méthode inconnue exige d'abord une authentification valide ; seule `getOpenSubsonicExtensions` répond sans compte.
- `p`, `t`, `s` et `apiKey` sont masqués dans les spans HTTP. Aucun de ces paramètres n'est journalisé.
- Le portage d'un compte est identique à `/api/v1` : favoris, écoutes et playlists de ce compte seulement.

### Correspondances

- `star`, `unstar`, `getStarred*` : favoris de piste (ADR-0014) pour une piste ; étoiles d'album et d'artiste propres à cette surface (amendement du 6 décembre 2026).
- `scrobble` : `submission=false` (lecture en cours) n'écrit rien en base ; il alimente `getNowPlaying` (amendement du 6 décembre 2026). `submission=true` enregistre une écoute `source=api` par le service de scrobble, avec la durée de la piste : le client Subsonic ne scrobble qu'après avoir atteint son propre seuil.
- Playlists : celles du compte. Les playlists `manual` sont modifiables ; `auto` et `hybrid` sont lues résolues et refusées en écriture (code 50).
- Genres : tags de la facette `genre`, assertés sur la piste, son album ou un de ses artistes (même union que `GET /api/v1/tags/{tagId}/tracks`).
- `stream` : original par défaut et avec `format=raw` ; `format=opus` ou `ogg` → Opus ; un autre format ou un `maxBitRate` inférieur au débit source → AAC, borné à 64..320 kbit/s. MP3 n'est pas produit. `Range`, `HEAD` et `ETag` passent par le même service de fichiers que `/api/v1/stream`.
- `getCoverArt` accepte un identifiant d'album, de piste, d'artiste, de playlist ou de pochette ; `size` est arrondi à 64, 128, 256, 512 ou 1024 px, redimensionné par ffmpeg et mis en cache (cinq fichiers au plus par pochette).
- `createPlaylist` avec `playlistId` et `updatePlaylist` ne réécrivent que les lignes changées : un morceau conservé garde sa date et son auteur d'ajout.

## Conséquences

- Le mot de passe Subsonic survit à la déconnexion : c'est un secret distinct, révoqué dans Réglages. Un changement du mot de passe de connexion (`PATCH /auth/me`) ou sa réinitialisation par le propriétaire le supprime, avec la clé `apiKey` ([ADR-0017](0017-family-accounts.md)).
- Changer `SONAR_SECRET` rend les mots de passe Subsonic illisibles : la vérification échoue (40/44) et chaque compte doit en régénérer un. Les sessions web ne sont pas touchées.
- Le mot de passe Subsonic circule en clair dans l'URL avec `p` ou `apiKey`, et le couple `t`/`s` est rejouable : HTTPS est obligatoire hors du réseau local (runbook). Le mot de passe de connexion n'est accepté qu'en `p`, jamais en jeton.
- La migration `9_subsonic_credentials` ajoute une table vide et ne touche aucune ligne existante. Elle est idempotente (`IF NOT EXISTS`). Le migrateur n'exécute que les identifiants supérieurs au dernier appliqué : une base qui applique `9` avant `7` et `8` (autres tranches) sauterait ces dernières. Ne pas faire tourner cette branche sur une base réelle avant la fusion de `7` et `8`, ou les rendre idempotentes et les rejouer.
- Le reverse proxy doit transmettre `/rest/*` au serveur (Caddyfile).
- Le backend Go n'est pas encore implémenté (ADR-0010) ; quand il le sera, il héritera de l'API Subsonic de Navidrome et devra exposer `/api/v1/settings/subsonic` pour passer le bloc de conformité Subsonic.
- Le masquage de `p`, `t`, `s` et `apiKey` dans les spans est posé sur le serveur (`main.ts`) ; il n'est pas couvert par un test automatique.
- Aucune dépendance ajoutée : `node:crypto`, ffmpeg et le sérialiseur XML écrit pour cette surface suffisent.

## Amendement du 6 décembre 2026 — compatibilité complète

### Contexte

La première surface servait 29 méthodes et répondait 0 aux autres. Des clients (Symfonium, Feishin, DSub) appellent aussi la file sauvegardée, les signets, les notes, les étoiles d'album, `getNowPlaying`, `getArtistInfo2` ou `getScanStatus`, et certains affichent une erreur ou désactivent une vue quand la méthode échoue.

### Décision

- Chaque méthode de Subsonic 1.16.1 et d'OpenSubsonic a un statut dans l'[inventaire du contrat](../spec/contract/subsonic.md#inventaire-des-méthodes) : implémentée, vide ou refusée avec un code précis. Le serveur déclare les méthodes refusées dans une table (`subsonic/methods.ts`) et un test compare cette table et les méthodes servies à l'inventaire : une méthode ne peut plus être servie sans être documentée.
- Méthodes refusées : vidéos, HLS, avatar, podcasts en écriture, jukebox (50), chat en écriture, `reportPlayback`, similarité sonique et négociation de transcodage. Les lectures de podcasts, de vidéos et de chat répondent des listes vides, comme Navidrome quand la fonction est désactivée.
- État Subsonic par compte, ajouté par la migration additive `10_subsonic_state` : `album_stars`, `artist_stars`, `track_ratings`, `album_ratings`, `artist_ratings`, `play_queues`, `play_queue_entries`, `bookmarks`, plus `internet_radio_stations` (commune au serveur) et la colonne `share_links.description`. Les étoiles de piste restent les favoris de piste (ADR-0014). Chaque table par compte référence `users` avec `ON DELETE CASCADE` et l'objet visé (`tracks`, `albums`, `artists`) avec `ON DELETE CASCADE` : supprimer un membre (ADR-0017) ou un morceau nettoie ces lignes.
- Les étoiles et les notes d'album et d'artiste ne sont pas exposées par `/api/v1` : elles n'existent que pour les clients Subsonic. `/api/v1` et `openapi.yaml` ne changent pas.
- `averageRating` n'est pas servi : dans un foyer, la moyenne trahit la note de l'autre compte.
- `getNowPlaying` lit un état en mémoire du serveur alimenté par `scrobble` `submission=false`, qui expire après la durée de la piste plus 60 secondes. Chaque compte ne voit que ses propres lectures, propriétaire compris : les écoutes sont privées (ADR-0017).
- Gestion des comptes : `getUsers`, `createUser`, `updateUser`, `deleteUser` et `changePassword` sont réservés au propriétaire et appellent `auth/members.ts`, avec les mêmes transactions et révocations que `/api/v1/users`. Aucun compte propriétaire n'est modifié par cette surface : changer son propre mot de passe exige le mot de passe actuel (`PATCH /auth/me`), que Subsonic ne transmet pas.
- Partages : `createShare` et suivants utilisent `share_links` avec les règles de `POST /api/v1/shares` (cible existante, playlist du compte, échéance ≤ 365 jours) ; chaque compte ne voit que ses liens.
- Radios internet : stations communes ; seul le propriétaire les gère. Les URL sont limitées à `http` et `https` sans identifiants, et Sonar ne les contacte jamais (pas de requête côté serveur, donc pas de SSRF).
- `startScan` lance le job de scan de `POST /api/v1/library/scan` (propriétaire) ; `getScanStatus` lit les jobs.
- `getArtistInfo*` et `getAlbumInfo*` ne contactent aucun service tiers : le code Last.fm existant ne sert qu'au scrobble, et ajouter un appel sortant demanderait une décision séparée. Les artistes similaires viennent des tags partagés ; `getSimilarSongs*` réutilise le service de morceaux similaires.
- Extensions annoncées : `formPost`, `apiKeyAuthentication`, `songLyrics`, `indexBasedQueue`, `topSongsByArtistId`. `tokenInfo` répond le nom du compte authentifié.

### Conséquences

- `10_subsonic_state` crée neuf tables vides et ajoute une colonne nullable à `share_links` ; aucune ligne existante n'est réécrite. Elle est idempotente (`IF NOT EXISTS`, colonne ajoutée seulement si absente) et numérotée au-dessus des migrations publiées.
- Une sauvegarde antérieure restaurée perd les étoiles d'album et d'artiste, les notes, les files, les signets et les radios créés depuis.
- La lecture en cours est perdue au redémarrage du serveur ; un client la reconstitue au morceau suivant.
- Les URL de radio sont des données fournies par le propriétaire et rendues telles quelles aux clients ; un client qui les ouvre contacte ces adresses lui-même.

## Amendement du 24 décembre 2026 — notes et étoiles dans `/api/v1`

- Les notes et les étoiles d'album et d'artiste ne sont plus réservées aux clients Subsonic : `/api/v1/annotations/{targetType}/{targetId}` les lit et les change ([S29](../spec/features/S29-notes-et-favoris.md)). Cette décision remplace la ligne contraire de l'amendement du 6 décembre 2026.
- Les tables de `10_subsonic_state` servent telles quelles : pas de migration, une seule valeur par compte et par objet pour les deux surfaces.
- L'annotation est une ressource à part, et non un champ de `Track`, `Album` et `Artist` : les listes ne paient pas la lecture des notes, et le contrat de ces objets ne change pas.
- `averageRating` reste non servi, pour la même raison.
