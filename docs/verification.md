# Vérification — commandes et résultats observés

Vérifications locales sur macOS arm64, Node 24 et pnpm 12. Les résultats GitHub Actions sont séparés des résultats locaux.

## Contrôles locaux

```bash
pnpm check       # quatre couches de lint, typecheck, tests, fmt, contrat — tout doit passer
```

`pnpm check` lance les quatre couches de lint fixées par [ADR-0024](adr/0024-lint-effect-quatre-couches.md), le typage des paquets, Vitest et les fixtures de règles, le contrôle du format et la validation du contrat. Résultat du 4 décembre 2026 avec `VITEST_MAX_WORKERS=4 pnpm check` après le lot P7 : 524 tests sur 524 (86 fichiers), zéro avertissement de lint et format conforme. Le contrôle OpenAPI signale deux avertissements existants sur les chemins des plugins. Branche `p5/social`, 5 décembre 2026, même commande : 570 tests sur 570 (92 fichiers), zéro avertissement de lint typé ou Effect, format conforme, contrat 1.2.0 valide.

### Quatre couches de lint (6 décembre 2026)

`pnpm check` sur la change `nqkxmxot`, au-dessus de `onpqskmv` :

- `pnpm lint:effect:ast` : aucune règle structurelle ne se déclenche ; `pnpm test:effect:ast` passe ses 6 fixtures.
- `pnpm lint:effect` : 0 avertissement, 360 fichiers, 110 règles.
- `pnpm lint:effect:tsgo` : 0 avertissement, 360 fichiers, 132 règles.
- `pnpm lint` : 0 avertissement, 444 fichiers, 127 règles, `anti-slop/*` inclus.
- `pnpm typecheck` : aucune erreur. `pnpm test` : 767 tests sur 767 (126 fichiers). `pnpm fmt:check` : 501 fichiers conformes. Contrat valide, `paths=85 operations=116 schemas=175 refs=231`.

Cinq règles type-aware restent désactivées : trois trouvent un défaut réel dans le code existant et sont chiffrées dans [S9-004](tickets/S9-004-effect-tsgo-regles-desactivees.md), deux signalent les annotations `@stability` d'Effect. Trois règles anti-slop restent hors de la porte faute d'être mesurées sur le code existant : [S9-005](tickets/S9-005-antislop-regles-restantes.md).

### Mix hebdomadaire P6

Dans le workspace isolé `p6-weekly-mix`, `VITEST_MAX_WORKERS=4 pnpm check` : 541 tests passent. `pnpm e2e` : 64 tests Chromium passent, dont les quatre parcours du mix. `pnpm e2e:pwa` : quatre tests passent. Les parcours UI utilisent des réponses de mix contrôlées ; les [tests HTTP Effect](../apps/server-effect/src/http/weekly-mix.test.ts) vérifient séparément le classement et l'isolation sur SQLite. La revue a relevé qu'une déconnexion inter-onglets laissait la sélection visible ; un test Chromium couvre maintenant ce cas.

Suite de l'issue #3 (UI P5 finie, correctifs de revue Subsonic, tickets S15), rebasée sur la revue A2 : `pnpm check` passe 654 tests, la conformité Effect 54 contrôles sur 54, `pnpm e2e` 74 tests Chromium et `pnpm e2e:pwa` quatre tests.

Intégration du 5 décembre 2026 (recherches récentes, A2, P5, Subsonic) : `pnpm check` passe 637 tests, `pnpm e2e` 72 tests Chromium, `pnpm e2e:pwa` quatre tests, et la conformité Effect 54 contrôles sur 54 sur une base neuve. Pas de résultat Go ni de déploiement.

### Revue A2 (comptes famille)

Branche `a2/family-review`, 5 décembre 2026, après les correctifs de la revue indépendante : `VITEST_MAX_WORKERS=4 pnpm check` passe 643 tests sur 643 (106 fichiers), zéro avertissement de lint typé ou Effect, format conforme, contrat valide. Conformité Effect : 54 contrôles sur 54 sur une base neuve, backend jetable sur `SONAR_PORT=19720` avec un dossier sous `/tmp/claude-501/`, arrêté ensuite ; le contrôle `family: a password reset revokes the member session` vérifie aussi le refus du mot de passe Subsonic (erreur 44). `SONAR_E2E_BACKEND_PORT=18580 SONAR_E2E_WEB_PORT=13500 pnpm exec playwright test apps/web/e2e/family.spec.ts apps/web/e2e/a11y.spec.ts` : 16 tests Chromium passent. Pas de résultat Go.

### Suites sécurité (`SONAR_PUBLIC_URL` et plafond des corps HTTP)

Bookmark `followups/security-limits`, 6 décembre 2026, sur `main@origin` (`ea1ff758`), après la revue de sécurité indépendante et ses correctifs :

- `VITEST_MAX_WORKERS=4 pnpm check` : 695 tests sur 695 (110 fichiers), zéro avertissement de lint typé ou Effect, format conforme, contrat 1.2.0 valide (`paths=85 operations=116 schemas=172 refs=228`, 35 opérations avec `requestBody` déclarant `413 PayloadTooLarge`).
- Conformité Effect : 55 contrôles sur 55 sur une base neuve, dont `contract: served document equals the frozen file`. Backend jetable sur `SONAR_PORT=20120` (`SONAR_BASE_URL=http://127.0.0.1:20120`) avec un dossier sous `/tmp/claude-501/`, arrêté ensuite.
- `SONAR_E2E_BACKEND_PORT=18980 SONAR_E2E_WEB_PORT=13900 pnpm exec playwright test apps/web/e2e/public-share.spec.ts apps/web/e2e/app.spec.ts` : 14 tests Chromium passent (24,5 s).
- Pile Compose isolée sous OrbStack (`-p sonar-sec-verify`, sous-réseau `172.31.242.0/24`, port hôte `127.0.0.1:18088`, `SONAR_PUBLIC_URL=https://sonar.verify.ts.net`, `SONAR_MAX_BODY_BYTES=1048576`, démontée ensuite) : un `X-Forwarded-Host: evil.example` forgé à travers Caddy renvoie `og:url="https://sonar.verify.ts.net/share/<token>"` ; un corps de `1048577` octets (avec `Content-Length` comme en `Transfer-Encoding: chunked`) renvoie `413` à travers Caddy ; un appel direct sur le conteneur `server` renvoie `413 application/problem+json` (`code: "payload_too_large"`).

Pas de résultat Go ni de déploiement.

### Suites auth et SQLite (limite par adresse, révocation, invitations, PRAGMA)

Bookmark `followups/auth-sqlite`, 5 décembre 2026, après fusion de `main@origin` (`00a91c41`) et les correctifs de la revue de sécurité indépendante :

- `VITEST_MAX_WORKERS=4 pnpm check` : 680 tests sur 680 (108 fichiers), zéro avertissement de lint typé ou Effect, format conforme, contrat valide.
- Conformité Effect : 55 contrôles sur 55 sur une base neuve, dont `contract: served document equals the frozen file` et le nouveau `social: the recipient username matches without regard to case`. Backend jetable sur `SONAR_PORT=19820` avec un dossier sous `/tmp/claude-501/`, arrêté ensuite.
- `SONAR_E2E_BACKEND_PORT=18680 SONAR_E2E_WEB_PORT=13600 pnpm exec playwright test apps/web/e2e/family.spec.ts apps/web/e2e/social.spec.ts apps/web/e2e/subsonic.spec.ts apps/web/e2e/app.spec.ts` : 17 tests Chromium passent.
- Chaîne de proxys rejouée sous OrbStack : `Caddyfile` réel en `172.31.240.2` devant le serveur réel (`node:24-alpine`, dépôt monté), réseau `172.31.240.0/24` avec passerelle `.1` et plage `.128/25`. Après 30 échecs depuis `X-Forwarded-For: 100.101.1.2`, cette adresse reçoit `429`, `100.101.1.3` reçoit encore `401`, et `9.9.9.9, 100.101.1.2` reste bloqué. Une première passe a montré deux erreurs de montage, corrigées avant la livraison : le serveur doit aussi approuver la passerelle, et sans `ip_range` un autre conteneur peut prendre l'adresse de Caddy.
- `database.test.ts` relit les PRAGMA sur une base fichier : `journal_mode=wal`, `synchronous=1` (NORMAL), `busy_timeout=5000`, `foreign_keys=1`. Avant le correctif, `synchronous` valait 2 (FULL).

Pas de résultat Go ni de déploiement.

La conformité Effect passe 35 contrôles sur 35 sur une base isolée, dont l'égalité de `/openapi.json` avec le contrat gelé et le GET privé sans historique. Pas de résultat Go ni de déploiement.

## Conformance (juge du contrat)

Démarrez un backend de test sur un port libre, avec une base neuve. N'utilisez pas l'adresse de l'instance déployée : la suite écrit des données de test.

```bash
pnpm conformance:fixtures
conf_dir=$(mktemp -d "${TMPDIR:-/tmp}/sonar-conf.XXXXXX")
mkdir -p "$conf_dir"/{inbox,library,cache}
cp -R packages/conformance/fixtures/library/. "$conf_dir/inbox/"
SONAR_DATA_DIR="$conf_dir" SONAR_DB_PATH="$conf_dir/sonar.db" \
SONAR_INBOX_DIR="$conf_dir/inbox" \
SONAR_ACQUISITION_MANIFEST="$PWD/packages/conformance/fixtures/acquisition/manifest.json" \
SONAR_IMPORT_DIR="$PWD/packages/conformance/fixtures/import" \
SONAR_SCROBBLE_OFFLINE=1 \
SONAR_LIBRARY_DIR="$conf_dir/library" SONAR_CACHE_DIR="$conf_dir/cache" \
SONAR_PORT=19320 node apps/server-effect/src/main.ts
```

Les scénarios P5 ont besoin de deux comptes membres en plus du propriétaire. La suite les crée par `POST /api/v1/users` avec la session du propriétaire, après les contrôles des comptes famille (A2).

Dans un second terminal, lancez la suite contre ce backend de test :

```bash
SONAR_BASE_URL=http://127.0.0.1:19320 pnpm conformance
```

Résultat P5 du 5 décembre 2026 sur la branche `p5/social`, Effect seulement : 48 contrôles sur 48, dont 14 contrôles `social:`. Le backend jetable tournait sur `SONAR_PORT=19620` avec un dossier sous `/tmp/claude-501/`, puis il a été arrêté. Le premier contrôle confirme que `GET /openapi.json` est identique au contrat 1.2.0.

Résultat sur Effect : 34 contrôles sur 34 (repassé après le récapitulatif annuel P6, client seul). `pnpm conformance` refuse de démarrer sans `SONAR_BASE_URL` : l'ancien défaut `127.0.0.1:8080` visait l'instance OrbStack. La suite vérifie notamment les favoris, le rejet des corrections DSL invalides ou périmées, l'ordre enregistré d'une playlist après déplacement et l'égalité du contrat servi. Aucun résultat sur Go.

La suite couvre : contrat servi = contrat gelé, auth/CSRF, scan/stats, pagination, stream (Range, HEAD, 304, 416), transcode, pochettes, tags/alias/parents/précédence, DSL, playlists (manuel/auto/hybride, conflit, gel), acquisition (découverte locale, doublon, idempotence, cache), scrobble (seuil, réglages sans fuite, outbox), import YouTube Music, export JSON, jobs, logout.

## e2e (navigateur réel)

```bash
pnpm exec playwright install chromium   # une fois
pnpm e2e
```

Résultats Chromium du 4 décembre 2026 : 52 scénarios avec `pnpm e2e`, dont le minuteur, les notifications de changement de piste, l'amplification du volume, l'égaliseur, les transitions (gapless/crossfade), la normalisation EBU R128, le parcours file clavier + glisser-déposer, le lien de partage public Open Graph, le transfert d'écoute confirmé entre deux navigateurs et télécommande SSE (`device-handoff.spec.ts`), les raccourcis personnalisés et la réorganisation persistante des playlists. Pour isoler les ports, la passe a utilisé `SONAR_E2E_BACKEND_PORT=18080` et `SONAR_E2E_WEB_PORT=13000`.

`pnpm e2e:pwa` construit le client statique et le sert avec l'API sur la même origine. Les quatre scénarios passent : rechargement du client hors-ligne, lecture réelle d'une piste téléchargée, absence de repli réseau après éviction et verrouillage après déconnexion.

Lot P7 (4 décembre 2026, mêmes ports) : `quick-wins.spec.ts` passe 5 scénarios sur 5 (lecture automatique, radio d'album, album hors-ligne, ajout depuis la barre de lecture, Historique). `a11y.spec.ts` couvre `/history` sans violation. Sur cette machine chargée, deux pages a11y différentes à chaque passe ont expiré à la connexion (`/artists` et `/tags`, puis `/offline` et `/imports`) ; elles ne touchent pas au code du lot.

Récapitulatif annuel P6 (4 décembre 2026, mêmes ports) : `recap.spec.ts` passe (écoutes déclarées, classement, export PNG 1080 × 1920 vérifié par son en-tête, année précédente vide) ; `a11y.spec.ts` couvre `/recap` et `/history` sans violation ; le scénario Historique de `quick-wins.spec.ts` passe toujours. Le serveur E2E tourne avec `VITE_SONAR_DEVTOOLS=off` : le bouton de l'inspecteur Effect UI, fixé en haut à droite, interceptait les clics sur les actions d'en-tête de page. Sans l'inspecteur, la suite complète passe **60 scénarios sur 60** en 1,8 min (`pnpm exec playwright test`, mêmes ports). Elle a révélé deux violations axe sur `/settings`, que la CI ne voyait pas avec l'inspecteur actif : le graphique TanStack de l'égaliseur était focusable dans un bloc `aria-hidden`, et l'opacité 0,6 du bloc désactivé faisait tomber le contraste des libellés à 2,7:1. Les deux sont corrigées.

Interface web P5 (5 décembre 2026, workspace `p5-web`, `SONAR_E2E_BACKEND_PORT=18741 SONAR_E2E_WEB_PORT=13741 pnpm e2e`) : **74 scénarios sur 74** en 2,7 min. `social.spec.ts` ajoute deux scénarios. Chacun crée son membre par la page Famille, puis ouvre un second contexte Chromium authentifié :

- **Salon** : l'invitation est acceptée par identifiant et la même piste est ajoutée deux fois. Pendant qu'un déplacement de l'invité est retenu, l'hôte en fait un autre. L'invité reçoit le conflit, relit l'ordre confirmé, recommence, et les deux vues convergent, y compris après rechargement. Seul l'hôte lance le son (`mediaSession` à `playing`, badge « File du salon »). Chez l'invité, aucun bouton de lecture ni aucun `audio` actif. « Revenir à ma file » restitue la piste personnelle, et un rechargement ne relance rien. Le retrait de l'invité remplace sa vue par « Salon indisponible » avec un retour aux salons. La fermeture renvoie l'hôte à la liste vide.
- **Fusion** : chaque compte coche séparément son consentement, et aucun score n'apparaît avant le second. Avec 6 et 5 favoris dont 3 communs, les deux vues affichent 38 %. La révocation par l'hôte fait passer la page de l'autre compte à « Fusion indisponible » pendant la consultation.

Après la revue indépendante, même jour et mêmes ports : `pnpm e2e` passe **74 scénarios sur 74** en 2,9 min. `pnpm check` passe 648 tests sur 648 (106 fichiers), sans avertissement de lint typé ou Effect, avec un format conforme et un contrat valide. `social.spec.ts` couvre maintenant aussi les points suivants :

- **Session neuve :** l'invité, depuis un contexte navigateur neuf, retrouve le salon et la même file confirmée que l'hôte. L'autre compte retrouve de même la fusion active à 38 %. Aucune clé `localStorage` liée au salon ou à la fusion n'est présente.
- **Départ :** l'invité quitte un second salon. Les titres de `/queue` restent identiques avant et après, chez lui comme chez l'hôte.
- **P4 :** l'offre « Proposer cet appareil » de l'hôte apparaît dans une autre session du propriétaire. Dans le panneau Appareils de l'invité, on lit « Aucun autre appareil ne propose sa lecture. » et aucun bouton « Reprendre ici ».

Les pistes de test durent 3 s : l'hôte met donc la lecture du salon en pause dès qu'elle démarre, et l'invité doit converger vers la file confirmée de l'hôte plutôt que vers un nombre fixe de pistes. Avec `--repeat-each=3`, le fichier passe 6 fois sur 6.

Côté Vitest, le badge « File du salon » ne s'affiche plus que pendant la réservation ou la lecture. Il disparaît en phase vide, en conflit, après une perte d'accès ou un échec. Deux tests vérifient qu'ignorer une invitation de salon ou une fusion ne déclenche aucune acceptation et ramène à la liste.

Ces passes ont mis en évidence deux manques côté client. La page de fusion n'interrogeait pas le serveur : une révocation restait invisible jusqu'au rechargement. Le lecteur de l'hôte ne signalait pas non plus la file du salon. Même jour, `pnpm check` : 645 tests sur 645 (106 fichiers), zéro avertissement de lint typé ou Effect, format conforme, contrat valide. Pas de changement serveur, donc pas de nouvelle passe de conformité.

Captures : `/tmp/sonar-e2e-shots` (curatées dans `docs/screens/`).

## Clients Subsonic réels

Lancez [`scripts/subsonic-client-smoke.sh`](../scripts/subsonic-client-smoke.sh) contre un backend jetable **neuf**, démarré comme pour la conformité :

```bash
SONAR_BASE_URL=http://127.0.0.1:19922 scripts/subsonic-client-smoke.sh
```

Le script crée le propriétaire, scanne les fixtures, génère les mots de passe Subsonic, crée un membre et deux tags de genre. Il pilote ensuite `/rest` avec deux bibliothèques clientes tierces. Il lui faut `uvx`, `nix`, `ffmpeg` et `ffprobe`. Au premier lancement, il télécharge les deux bibliothèques épinglées ; elles restent ensuite en cache.

| Client | Version | Lancement | Format et transport | Authentification |
| --- | --- | --- | --- | --- |
| [py-opensonic](https://pypi.org/project/py-opensonic/) (`libopensonic`) | 11.0.0 | `uvx --with py-opensonic==11.0.0 python -I` | JSON ; `POST` formulaire avec `.view`, puis `GET` sans `.view` | `apiKey`, `u`+`t`+`s`, `u`+`p=enc:` |
| [go-subsonic](https://github.com/supersonic-app/go-subsonic), la bibliothèque du lecteur Supersonic | `v0.0.0-20261123163332-1cb7388ce531` | `nix shell nixpkgs#go --command go run .` (Go 1.27.4) | XML et JSON ; `GET`, et `POST` formulaire pour les playlists | `u`+`t`+`s`, `u`+`p` en clair, `u`+`p=enc:`, `apiKey` |

go-subsonic n'a pas de mode `apiKey` : le script retire `u`, `p`, `t` et `s` dans un transport HTTP et les remplace par `apiKey`. Il vérifie aussi que le mot de passe de connexion passe en `p` et qu'il est refusé sous forme de jeton.

Résultat du 5 décembre 2026, backend Effect jetable sous `/tmp/claude-501/` : py-opensonic passe **317 contrôles sur 317** et go-subsonic **360 sur 360**. Chaque client passe les méthodes suivantes dans chacun de ses modes, ce qui couvre chaque mode d'authentification en XML comme en JSON :

- `ping`, `getLicense`, `getOpenSubsonicExtensions` et `getMusicFolders` ;
- `getArtists`, `getArtist`, `getAlbum`, `getSong`, `getIndexes` et `getMusicDirectory` ;
- `getAlbumList` (`newest`) et `getAlbumList2` avec les types `newest`, `random`, `frequent`, `recent`, `alphabeticalByName`, `alphabeticalByArtist`, `starred`, `highest`, `byYear` et `byGenre` ;
- `search3`, y compris la requête vide `""`, `getRandomSongs`, `getGenres` et `getSongsByGenre` ;
- `getCoverArt`, décodé comme image JPEG ;
- `stream` : l'original FLAC ou M4A, puis `maxBitRate=96` en AAC, `format=opus` en Opus et `format=mp3` en AAC. `ffprobe` identifie chaque flux et `ffmpeg` le décode sans erreur. `Range: bytes=0-99` répond 206 avec 100 octets ;
- `getLyricsBySongId`, et `download` avec py-opensonic ;
- `star`, `unstar`, `getStarred2` et `scrobble`, avec `submission=false` puis `true` ;
- `createPlaylist`, en création puis en remplacement, `updatePlaylist` (renommage, commentaire, ajout et retrait par index), `getPlaylist`, `getPlaylists` et `deletePlaylist` ;
- `getUser` ;
- les erreurs 40, 44, 70 et 0 (méthode non prise en charge).

Avec son propre mot de passe Subsonic, le membre passe la même série. Il ne voit ni les playlists ni les favoris du propriétaire : `getPlaylist` et `deletePlaylist` sur une playlist du propriétaire répondent 70, et `getPlaylists&username=owner` ainsi que `getUser` du propriétaire répondent 50.

Le client a révélé un écart serveur, corrigé avec un test de régression : les albums de `getAlbumList` n'avaient pas de champ `name`, et py-opensonic refusait la réponse (`MissingField`). Deux défauts relèvent des clients et restent hors du serveur :

- `get_music_folders` de py-opensonic parcourt l'objet `musicFolders` au lieu de `musicFolders.musicFolder`. Le script décode donc la liste avec le modèle `MusicFolder` du client.
- Les schémas zod de Feishin (`subsonic-types.ts`) contredisent la spec : `albumCount` y est une chaîne et `starred` un booléen. Ils ne servent donc pas d'oracle.

Avec le correctif, même jour, `VITEST_MAX_WORKERS=4 pnpm check` passe 655 tests sur 655 (106 fichiers), sans avertissement de lint typé ou Effect, avec un format conforme et un contrat valide. La conformité Effect passe 54 contrôles sur 54 sur un backend neuf (`SONAR_PORT=19921`), et `SONAR_E2E_BACKEND_PORT=18780 SONAR_E2E_WEB_PORT=13700 pnpm exec playwright test apps/web/e2e/subsonic.spec.ts` passe 1 test Chromium sur 1.

À la même date, `curl` confirme aussi les points suivants : `HEAD` sur `stream` renvoie les en-têtes sans corps, `/rest/ping.view/` répond, et un formulaire `POST` avec `charset=UTF-8` est accepté. Les erreurs de `stream` et de `getCoverArt` répondent HTTP 200 avec l'enveloppe XML.

### Compatibilité Subsonic complète (S14-006 à S14-010)

Branche `subsonic/full-compat`, 6 décembre 2026, après les correctifs de la revue de sécurité indépendante (masquage de `password` dans `subsonicRedactionLayer`, garde `trustedProxies` sur `X-Forwarded-Host`/`X-Forwarded-Proto` dans les URL de partage, rejet des caractères de contrôle CR/LF dans les URL de radio, restriction du repli direct `blobs.id` dans `coverBlobFor`, plafond par compte dans `SubsonicNowPlaying`) :

- `VITEST_MAX_WORKERS=4 pnpm check` : 699 tests sur 699 (112 fichiers), zéro avertissement de lint typé ou Effect, format conforme, contrat OpenAPI valide. L'inventaire de 87 méthodes (66 implémentées, 4 vides, 17 refusées) est vérifié automatiquement par `apps/server-effect/src/subsonic/inventory.test.ts`.
- Conformité Effect (`SONAR_PORT=20020`, dossier temporaire sous `/tmp/claude-501/`, arrêté et nettoyé ensuite) : 55 contrôles sur 55, dont `tokenInfo`, les 5 extensions OpenSubsonic, `setRating`, `savePlayQueueByIndex`/`getPlayQueueByIndex`, signets, `getScanStatus` et radios internet.
- Clients Subsonic réels (`SONAR_PORT=20021`, backend jetable neuf, arrêté et nettoyé ensuite) : `scripts/subsonic-client-smoke.sh` passe 471 contrôles sur 471 pour `py-opensonic 11.0.0` et 486 sur 486 pour `go-subsonic`.
- `SONAR_E2E_BACKEND_PORT=18880 SONAR_E2E_WEB_PORT=13800 pnpm exec playwright test apps/web/e2e/subsonic.spec.ts apps/web/e2e/family.spec.ts` : 2 tests Chromium sur 2 (13,8 s).

Pas de résultat Go ni de déploiement.

## Docker

```bash
docker build -t sonar .
docker run -d --name sonar -p 127.0.0.1:8080:8080 -v "$PWD/data:/data" -e SONAR_SECRET=... sonar
curl -fsS http://127.0.0.1:8080/health
curl -fsS http://127.0.0.1:8080/openapi.json
```

Les deux images se construisent sous OrbStack. Le smoke test backend obtient `200` sur `/health`, `/version` et `/openapi.json`. Le smoke test web obtient `200` sur `/login` et `/sw.js`, et `404` sur un asset absent.

### Pile complète (serveur + client + reverse proxy)

```bash
docker compose up -d --build
curl -s http://127.0.0.1:8080/health          # 200
curl -s -o /dev/null -w "%{http_code}\n" \
  http://127.0.0.1:8080/login                 # 200 (client)
curl -s http://127.0.0.1:8080/openapi.json    # contrat
```

Observé sur la pile réelle : `health` 200, `login` 200 (rendu client), `openapi.json` 200, `POST /auth/setup` 201, `GET /auth/me` 200, scan 200, `GET /library/export` 200 — tout passe par Caddy, **une seule origine**, donc les cookies de session fonctionnent.

## CI

Le [run du 3 décembre 2026 sur `main`](https://github.com/OzakIOne/sonar/actions/runs/47108087800) est vert. Les résultats des raccourcis personnalisables et de la réorganisation de playlists ci-dessus proviennent des vérifications locales. Ils ne constituent pas encore un run GitHub Actions pour ces changements.

Le [run du 4 décembre 2026 après le lot P7](https://github.com/OzakIOne/sonar/actions/runs/47418071862) passait `check` et `conformance`, avec deux échecs qui dataient d'avant le lot. Les deux sont corrigés, et le [run 47423869336](https://github.com/OzakIOne/sonar/actions/runs/47423869336) (`660822e8`) est **entièrement vert** : `check`, `conformance`, `e2e` et `docker`.

- `device-handoff.spec.ts` dépendait du temps qui passe. Les pistes du jeu de test durent quelques secondes, donc la lecture avançait avant le transfert. La source est maintenant mise en pause avant de proposer le transfert. La destination doit reprendre le même morceau, en pause, puis la télécommande passe au suivant. Le test ouvre deux contextes navigateur et dispose de 120 s. Il passe 3 fois sur 3 en local.
- `docker` : l'image tournait sous l'uid 1000, et le dossier `data/` du runner appartient à l'uid 1001. Le serveur s'arrêtait sur `SqlError: Failed to open database`. Le code de `/app` appartient désormais à root et reste lisible par tout uid ; seul `/data` est inscriptible. Le smoke test lance le conteneur avec `--user "$(id -u):$(id -g)"`. Vérifié sous OrbStack avec un volume de l'uid 1000 (utilisateur par défaut) et de l'uid 1001 (`--user`) : `/health` et `/version` répondent 200, et `/app` n'est pas modifiable.

## Ce qui n'est PAS couvert

- Providers Qobuz/Deezer/YouTube (interfaces seules, `503 provider_unavailable`).
- Import réseau YouTube Music (export JSON uniquement).
- La conformité du backend Go et le comportement de la PWA sur Safari iOS ne sont pas vérifiés par ces commandes.
- Last.fm réel (clés non disponibles dans la session) ; la livraison est couverte par un faux serveur HTTP.
- Les applications Subsonic natives (Symfonium, Feishin, DSub, play:Sub, Supersonic) demandent une personne devant un téléphone ou un bureau. Seules leurs bibliothèques, ou des bibliothèques équivalentes, tournent ici. Les 87 méthodes Subsonic 1.16.1 + OpenSubsonic sont inventoriées ; les 17 méthodes refusées (vidéos, HLS, avatar, écriture podcasts/chat, jukebox, similarité sonique, négociation transcodage, `reportPlayback`) répondent le code documenté dans `docs/spec/contract/subsonic.md`.
