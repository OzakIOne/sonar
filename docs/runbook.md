# Runbook d'exploitation

## Topologie

- Un serveur sonar (Mac/OrbStack aujourd'hui, NixOS plus tard), un volume `/data`.
- Accès distant recommandé via **Tailscale** : `tailscale serve https / http://127.0.0.1:8080`. Aucune IP publique, aucune redirection de port. Pour un serveur exposé sur internet, voir [Exposer Sonar sur internet](#exposer-sonar-sur-internet).
- Clients : navigateur, PWA installée, scripts locaux.

## Variables

| Variable | Rôle | Défaut |
| --- | --- | --- |
| `SONAR_SECRET` | clé des sessions, du CSRF et du chiffrement des tokens | **à définir** |
| `SONAR_API_TOKEN` | clé du serveur, vide = désactivée | vide |
| `SONAR_API_TOKEN_SCOPE` | plafond de la clé du serveur : `read`, `write` ou `full` | `full` |
| `SONAR_HOST` | adresse d'écoute du serveur ; `0.0.0.0` pour le réseau local | `127.0.0.1` (image Docker : `0.0.0.0`) |
| `SONAR_DB_PATH` | base SQLite | `./data/sonar.db` |
| `SONAR_INBOX_DIR` / `SONAR_LIBRARY_DIR` | import / arbre géré (même volume) ; définie, elle fige le champ de **Réglages → Bibliothèque** | `$SONAR_DATA_DIR/inbox`, `$SONAR_DATA_DIR/library` |
| `SONAR_LIBRARY_FOLDERS` | dossiers de bibliothèque indexés sur place, séparés par `:` (`;` sous Windows) ; définie, elle fige la liste | vide (réglable dans l'interface) |
| `SONAR_CACHE_DIR` | transcodes, pochettes, cache éphémère | `./data/cache` |
| `SONAR_TRANSCODE_CACHE_BYTES` | plafond du cache de transcode | 2 GiB |
| `SONAR_ACQUISITION_MANIFEST` | manifeste du provider local | vide |
| `SONAR_YTMUSIC_IMPORT_PATH` | export JSON par défaut | vide |
| `SONAR_SCROBBLE_OFFLINE` | coupe la livraison réseau (tests) | `0` |
| `SONAR_RECOMMENDATIONS_OFFLINE` | coupe les requêtes sortantes de recommandation (ListenBrainz, Labs, MusicBrainz) | `0` |
| `SONAR_LISTENBRAINZ_URL` | base de l'API ListenBrainz (dépôt d'écoutes, recommandations) | `https://api.listenbrainz.org` |
| `SONAR_LISTENBRAINZ_LABS_URL` | base des similarités ListenBrainz Labs | `https://labs.api.listenbrainz.org` |
| `SONAR_LOG_FORMAT` | logs Effect `pretty` ou `json` (ignoré si `SONAR_DEBUG=true`) | `pretty` |
| `SONAR_TRUSTED_PROXIES` | adresses ou plages CIDR, séparées par des virgules, dont le serveur lit `X-Forwarded-For` ; vide = jamais lu | vide (Compose : Caddy et la passerelle) |
| `SONAR_PUBLIC_URL` | origine publique (`https://sonar.example.ts.net`) des URL absolues, comme `og:url` des pages de partage ; vide = hôte de la requête | vide, **à définir en production** |
| `SONAR_MAX_BODY_BYTES` | plafond en octets des corps HTTP (serveur Effect et Caddy `request_body max_size`) | `1048576` (1 MiB) |
| `SONAR_NETWORK_SUBNET` / `SONAR_NETWORK_GATEWAY` / `SONAR_CADDY_ADDRESS` / `SONAR_NETWORK_IP_RANGE` | réseau Compose : sous-réseau, passerelle, adresse fixe de Caddy, plage des autres conteneurs (à changer ensemble) | `172.31.240.0/24`, `.1`, `.2`, `.128/25` |
| `SONAR_OTLP_ENDPOINT` | export OTLP HTTP (traces, métriques, logs) ; vide = désactivé | vide |
| `LASTFM_API_KEY` / `LASTFM_SHARED_SECRET` | scrobble Last.fm ; vides, le propriétaire peut les saisir dans Réglages | vide |

Les secrets vivent dans le Secret Catalog (Bitwarden) : `secret get LASTFM_API_KEY`, jamais dans un fichier du repo.

## Démarrage et vérification

```bash
docker compose up -d --build
curl -fsS http://127.0.0.1:8080/health
curl -fsS http://127.0.0.1:8080/version
```

`/health` répond 503 si la base ou ffmpeg est indisponible. Premier démarrage : `GET /api/v1/auth/status` → `setupRequired`, puis `POST /api/v1/auth/setup`.

Le serveur tourne sans privilèges ni capacités, sur un système de fichiers en lecture seule ([ADR-0039](adr/0039-images-docker-figees-et-durcies.md)) : seuls `/data` et `/tmp` sont inscriptibles. Par défaut, le processus utilise l'uid 1000 (`node`). Sous Linux, si `./data` appartient à un autre utilisateur, lancez le conteneur avec l'uid du propriétaire : `docker run --user "$(id -u):$(id -g)" …`, ou `user: "1001:1001"` dans `compose.yaml`. OrbStack sur Mac fait cette correspondance tout seul.

Trois conteneurs : `server`, `web`, `caddy`. Caddy sert le client et proxifie `/api`, `/health`, `/version`, `/openapi.json`, `/download`, `/rest` (clients Subsonic) et `/share` (pages de partage public) vers le serveur — une seule origine, donc cookies de session valides.

URL publique ([ADR-0009](adr/0009-auth.md#url-publique-absolue-6-décembre-2026)) : définissez `SONAR_PUBLIC_URL` avec l'adresse servie par `tailscale serve` (par exemple `https://sonar.tailnet.ts.net`). Sans elle, les pages de partage reprennent l'hôte de la requête et `tailscale serve` les ferait annoncer en `http://`. Le serveur ne lit `X-Forwarded-Host` et `X-Forwarded-Proto` que depuis un proxy de `SONAR_TRUSTED_PROXIES`. Vérification : `curl -s -H 'X-Forwarded-Host: evil.example' http://127.0.0.1:8080/share/<token> | grep og:url` doit afficher `SONAR_PUBLIC_URL`.

Plafond des corps HTTP ([ADR-0009](adr/0009-auth.md#plafond-des-corps-http-6-décembre-2026)) : `SONAR_MAX_BODY_BYTES` borne chaque corps entrant à 1 MiB par défaut côté serveur (`413 payload_too_large` sur `/api/v1`, enveloppe d'erreur Subsonic `413` sur `/rest`) et côté Caddy (`request_body max_size`). Vérification : `dd if=/dev/zero bs=1048577 count=1 2>/dev/null | curl -s -o /dev/null -w '%{http_code}\n' -X POST -H 'Content-Type: application/json' --data-binary @- http://127.0.0.1:8080/api/v1/auth/login` doit renvoyer `413`.

Derrière un proxy absent de `SONAR_TRUSTED_PROXIES`, tous les clients partagent la même adresse. Le blocage après vingt jetons faux et les réseaux autorisés d'un jeton s'appliquent alors à tous ensemble. Vérifiez `SONAR_TRUSTED_PROXIES` avant d'exposer le serveur.

La clé du serveur se règle aussi dans Réglages → Compte → Clé du serveur, dans la limite de `SONAR_API_TOKEN_SCOPE`. Une clé coupée répond `401 invalid_api_token` à la requête suivante. Au démarrage et à chaque changement, les jetons créés avec une autre clé ou une portée trop large sont révoqués avec leurs descendants.

Adresse client et limite des connexions ([ADR-0009](adr/0009-auth.md#adresse-client-derrière-un-proxy)) : `tailscale serve` remplace `X-Forwarded-For` par l'adresse tailnet du client. OrbStack ou Docker livrent ensuite la connexion à Caddy depuis la passerelle du réseau Compose (`SONAR_NETWORK_GATEWAY`). Caddy n'approuve que cette passerelle et l'ajoute à la chaîne ; le serveur n'approuve que Caddy et la passerelle, et garde l'adresse la plus à droite qui n'en fait pas partie. Ce montage suppose que le port 8080 reste publié sur `127.0.0.1` : un processus local peut écrire l'en-tête qu'il veut. Si vous publiez Caddy sur le réseau local, retirez `trusted_proxies` du `Caddyfile`, sinon un client du réseau choisit son adresse. Si `172.31.240.0/24` est déjà pris sur l'hôte, changez les quatre variables du réseau ensemble. Vérification après un déploiement : depuis deux appareils du tailnet, une série de mauvais mots de passe sur l'un ne doit pas bloquer la connexion de l'autre ; si les deux reçoivent `429`, la passerelle vue par Caddy n'est pas `SONAR_NETWORK_GATEWAY`. En mode natif sans proxy, laissez `SONAR_TRUSTED_PROXIES` vide.

Le serveur marque au démarrage tout job `queued`/`running` comme `failed` code `interrupted` : un scan interrompu ne bloque plus la file.

## Exposer Sonar sur internet

Le transfert d'écoute, la liste des appareils et la télécommande passent par le serveur : ils marchent entre deux réseaux dès que chaque appareil ouvre la même instance Sonar avec le même compte. Devant Caddy, le proxy public doit :

- servir en HTTPS, et `SONAR_PUBLIC_URL` porter cette adresse ;
- figurer dans `SONAR_TRUSTED_PROXIES`, sinon les limites de débit voient une seule adresse ;
- transmettre `GET /api/v1/playback/events` sans tampon ni compression, et tolérer plus de 25 secondes de silence : le serveur envoie un battement à ce rythme.

Si un appareil n'apparaît pas dans le panneau **Appareils**, vérifiez que cette requête reste ouverte et reçoit `: ping` toutes les 25 secondes.

## Relier deux serveurs

Un serveur peut lire la musique d'un autre tant que celui-ci est allumé ([S27](spec/features/S27-federation.md)).

1. Sur la machine qui possède la musique, rendez Sonar joignable. Il n'écoute que sur `127.0.0.1` par défaut. Le plus simple est `tailscale serve`, déjà en HTTPS. Sur le réseau local, définissez `SONAR_HOST=0.0.0.0` en mode natif, ou changez l'adresse publiée de Caddy avec Compose et suivez la remarque sur `trusted_proxies` ci-dessus ; ouvrez aussi le port dans le pare-feu.
2. Depuis l'autre machine, vérifiez : `curl -fsS http://<adresse>:8080/health`.
3. Sur la première, **Réglages → Serveurs reliés → Créer un accès**, puis copiez le jeton. Sur la seconde, **Ajouter un serveur** avec l'adresse sans `/api` et ce jeton.
4. Pour voir la musique dans les deux sens, recommencez en inversant les machines.

`http` n'est accepté que sur un réseau privé ou un tailnet : ailleurs, utilisez HTTPS. Un serveur éteint est masqué en une minute environ et revient en 30 secondes après son redémarrage. Changer `SONAR_SECRET` rend le jeton enregistré illisible : le serveur relié passe « Jeton refusé », retirez-le puis ajoutez-le de nouveau, ses tags et sa place dans les playlists sont conservés.

## Clients Subsonic (Symfonium, Feishin, DSub…)

La surface Subsonic vit sous `/rest` ([ADR-0018](adr/0018-subsonic-api.md), [contrat](spec/contract/subsonic.md)). Un reverse proxy devant Sonar doit transmettre `/rest/*` au serveur, comme le fait le `Caddyfile`.

1. Dans Sonar, ouvrez **Réglages › Clients Subsonic** et cliquez **Générer**. Copiez le mot de passe affiché : il ne sera plus montré.
2. Dans le client, ajoutez un serveur Subsonic (ou OpenSubsonic) avec l'adresse de Sonar telle qu'affichée dans le panneau (par exemple `https://musique.example.org`, sans `/rest`), votre nom d'utilisateur Sonar et ce mot de passe.
   - **Symfonium** : *Ajouter une source › Subsonic / OpenSubsonic*. L'option d'authentification par jeton fonctionne ; la clé d'API OpenSubsonic aussi (même valeur).
   - **Feishin** : *Ajouter un serveur › Subsonic*, cochez l'enregistrement du mot de passe.
3. Un appareil perdu : **Régénérer** (l'ancien mot de passe cesse immédiatement de fonctionner) ou **Révoquer**.

Le mot de passe Subsonic circule dans l'URL (`p`, `apiKey`) ou sous forme de jeton rejouable (`t`, `s`) : exposez `/rest` uniquement en HTTPS hors du réseau local. Les identifiants ne sont ni journalisés ni tracés. Dix échecs en 15 minutes depuis une même adresse bloquent l'identifiant concerné, comme la connexion web.

Changer `SONAR_SECRET` rend tous les mots de passe Subsonic illisibles : chaque compte doit en générer un nouveau. Changer son mot de passe de connexion (profil) ou le faire réinitialiser par le propriétaire révoque le mot de passe Subsonic et la clé `apiKey` : reconfigurez ensuite chaque client Subsonic avec un nouveau mot de passe généré dans les réglages.

La surface couvre les 87 méthodes Subsonic 1.16.1 et OpenSubsonic (66 implémentées, 4 vides, 17 refusées avec code documenté). Les radios internet sont gérées uniquement par le propriétaire (URL `http`/`https` sans identifiants, jamais contactées par le serveur). L'administration des comptes membres (`getUsers`, `createUser`, `updateUser`, `deleteUser`, `changePassword`) et `startScan` sont réservés au propriétaire ; le compte propriétaire n'est jamais modifiable par `/rest`. Les écoutes en cours (`getNowPlaying`), étoiles, notes, files sauvegardées, signets et partages sont strictement isolés par compte.

## Dossiers de bibliothèque sur plusieurs disques

Réglages → Bibliothèque liste l'inbox, l'arbre géré et les dossiers indexés sur place
([ADR-0031](adr/0031-dossiers-de-bibliotheque.md)). Sonar lit ces dossiers sans jamais y écrire ; un
disque absent rend ses pistes manquantes (masquées) jusqu'au prochain scan après son retour.

- Hors Docker : saisir le chemin absolu (`F:\Musique`, `/Volumes/Disque/Musique`, `/mnt/g/Musique`).
- Docker : monter chaque disque en lecture seule (`/mnt/f/Musique:/music/f:ro` dans `compose.yaml`),
  puis ajouter `/music/f` dans l'interface.
- Lancer un scan après l'enregistrement.

## Sauvegarde

```bash
# À lancer depuis la racine, avec le chemin du volume réellement monté.
# Vérifiez ce chemin si le montage Compose ou le mode natif diffère.
source_db="$PWD/data/sonar.db"
backup_dir="$PWD/data/backups"
umask 077
SONAR_DB_PATH="$source_db" SONAR_DATA_DIR="$PWD/data" \
  pnpm --filter @sonar/server-effect db:backup "$backup_dir/sonar-$(date -u +%Y%m%dT%H%M%SZ).db"
```

- À planifier quotidiennement (cron ou timer systemd) ; le backup utilise `VACUUM INTO`, donc cohérent serveur allumé.
- Conserver 14 jours, copier hors machine (Tailscale, restic, rsync).
- Refuse d'écraser une sauvegarde existante : le nom horodaté est volontaire.
- La base tourne en WAL avec `synchronous = NORMAL` ([ADR-0009](adr/0009-auth.md)) : après une coupure de courant de l'hôte, les dernières transactions validées peuvent manquer, mais la base reste intègre. Gardez `./data` sur un disque local (pas de NFS ni de SMB) et un seul serveur sur ce fichier ; `sonar.db-wal` et `sonar.db-shm` font partie de la base vivante et ne se suppriment jamais à la main.

## Tester la restauration sur une copie

Affectez à `backup` le chemin absolu d'une sauvegarde validée. La base active reste intacte.

```bash
umask 077
drill_dir=$(mktemp -d "${TMPDIR:-/tmp}/sonar-restore.XXXXXX")
cp "${backup:?chemin de sauvegarde requis}" "$drill_dir/sonar.db"
sqlite3 -readonly "$drill_dir/sonar.db" 'PRAGMA integrity_check;'
SONAR_DATA_DIR="$drill_dir" SONAR_DB_PATH="$drill_dir/sonar.db" \
  pnpm --filter @sonar/server-effect db:migrate
sqlite3 -readonly "$drill_dir/sonar.db" 'PRAGMA integrity_check; PRAGMA foreign_key_check;'
```

Attendez `ok` aux deux contrôles d'intégrité et aucune ligne au contrôle des clés étrangères. Pour une restauration d'urgence, arrêtez le serveur avant de remplacer son volume. Conservez l'ancien volume intact comme solution de repli, avec sa base et ses fichiers WAL éventuels.

## Mise à jour

Les migrations tournent au démarrage. Lisez les notes de la version cible avant `docker compose up -d`. Pour une version qui introduit les favoris, appliquez les contrôles ci-dessous avant de redémarrer le serveur.

### Vérifier la mise à jour qui introduit les favoris

1. Créez une sauvegarde cohérente en indiquant le chemin absolu de la base réellement montée. Gardez cette sauvegarde intacte.
2. Sur la sauvegarde, lancez l'inventaire en lecture seule ci-dessous. La recherche compte aussi les formes négatives. Elle peut compter une expression qui ne fait que mentionner le nom du filtre.
3. Si un compteur est non nul, examinez les expressions avec l'exploitant. Validez un plan de correction avant activation. Ne supprimez pas un prédicat automatiquement : sa suppression peut élargir le résultat d'une règle.
4. Restaurez la sauvegarde dans un répertoire isolé. Démarrez la migration avec les chemins de cette copie et vérifiez l'intégrité, les comptes, les pistes, les expressions et l'ajout de `track_favorites`. Relancez la migration : elle ne doit plus rien appliquer.
5. Demandez la revue humaine du contrat et de la migration, puis faites approuver le déploiement. Avant tout retour arrière après activation, sauvegardez aussi la base migrée pour conserver les nouveaux favoris. Restaurez et contrôlez les deux sauvegardes sur des copies distinctes.

```bash
# Affectez à backup le chemin absolu de la sauvegarde, jamais celui de la base active.
sqlite3 -readonly "${backup:?chemin de sauvegarde requis}" <<'SQL'
SELECT 'playlists', count(*) FROM playlists WHERE lower(rule) LIKE '%special%downloaded%';
SELECT 'saved_views', count(*) FROM saved_views WHERE lower(query) LIKE '%special%downloaded%';
SQL
```

Le [lot favoris](spec/features/P0-track-favorites.md) décrit le comportement des anciennes expressions après activation. Le [relevé de restauration](favorites-upgrade-check.md) contient les résultats de l'essai sur une copie de la base locale. Le journal de migration est `effect_sql_migrations`.

## Revenir sur une migration

Les migrations à partir de `12_artist_follows` ont un retour arrière scripté. Il annule la **dernière** migration appliquée et refuse toute migration antérieure à 12. Il supprime les données que la migration a permis de créer : par exemple les suivis d'artistes pour 12, les dossiers de playlists pour 13 (les playlists restent), tous les jetons d'API pour 23, seulement les jetons `full` pour 24, le journal de sécurité et les jetons limités à des réseaux ou créés par un jeton ou la clé du serveur pour 25.

1. Arrêtez le serveur, puis faites une [sauvegarde](#sauvegarde) et gardez-la intacte.
2. Répétez d'abord sur une copie, comme dans [Tester la restauration sur une copie](#tester-la-restauration-sur-une-copie), en remplaçant `db:migrate` par `db:rollback`.
3. Sur la base réelle, lancez la commande une fois par migration à annuler, de la plus récente à la plus ancienne. Chaque appel affiche `rolled back <migration>`.

```bash
pnpm --filter @sonar/server-effect db:rollback
sqlite3 -readonly "${SONAR_DB_PATH:?chemin de la base requis}" 'PRAGMA integrity_check; PRAGMA foreign_key_check;'
```

Redémarrer une version qui contient ces migrations les rejoue sans les données supprimées ; seule la sauvegarde les ramène.

## Comptes famille

Le propriétaire gère les membres dans Réglages → Famille, ou par `POST`, `PATCH` et `DELETE /api/v1/users` avec sa session et le CSRF, un [jeton d'API](api.md) `full` ou `SONAR_API_TOKEN` ([ADR-0017](adr/0017-family-accounts.md)). Il n'existe pas d'inscription publique.

- Transmettez l'identifiant et le mot de passe provisoire en dehors de Sonar. Le membre change ensuite son mot de passe par son profil ; ce changement garde sa session et déconnecte ses autres appareils et clients Subsonic, et révoque ses jetons d'API.
- Réinitialiser un mot de passe déconnecte tous les appareils du membre, y compris ses clients Subsonic : son mot de passe Subsonic est révoqué et il en génère un nouveau dans ses réglages. Ses jetons d'API sont révoqués aussi.
- **Supprimer un membre est irréversible.** Ses favoris, écoutes, playlists, vues, liens de partage, réglages de scrobbling, mot de passe Subsonic, jetons d'API, salons hébergés et fusions de goûts sont supprimés dans la même transaction ; vos salons et vos fusions avec lui restent, sans lui. Faites une [sauvegarde](#sauvegarde) juste avant ; seule une restauration complète de la base, qui annule aussi les changements postérieurs, le ramène.
- Le compte propriétaire n'est ni supprimable ni modifiable par ces routes.
- Après une suppression, `sqlite3 -readonly "$PWD/data/sonar.db" 'PRAGMA foreign_key_check;'` ne doit renvoyer aucune ligne.

## Export portable

```bash
pnpm --filter @sonar/server-effect db:export
```

Format : [docs/spec/export.md](spec/export.md). À faire avant toute opération risquée (migration, changement de machine).

## Pannes connues

| Symptôme | Diagnostic | Action |
| --- | --- | --- |
| `/health` 503, `ffmpeg: missing` | ffmpeg absent de l'image | reconstruire l'image, vérifier `ffmpeg -version` |
| Scan bloqué `running` | process tué en plein scan | redémarrer : le job passe `failed/interrupted`, relancer le scan |
| Stream 404 sur une piste existante | fichier déplacé hors de l'arbre | relancer un scan ; la piste passe `missing` |
| Transcodes qui remplissent le disque | plafond trop haut | baisser `SONAR_TRANSCODE_CACHE_BYTES`, purger `data/cache` |
| Scrobbles `pending` qui ne partent pas | token/clés absents, hors-ligne, ou plugin du service retiré | vérifier `GET /api/v1/settings/scrobbling` et `GET /api/v1/settings/scrobblers` ; la reprise se fait à une écoute suivante, au moins 5 minutes après l'essai précédent, sans limite d'essais |
| Démarrage en échec, `SqlError: Failed to open database` | `./data` non inscriptible par l'uid du conteneur (1000 par défaut) | lancer avec `--user "$(id -u):$(id -g)"` ou `chown -R 1000:1000 data` |
