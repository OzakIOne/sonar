# Sonar — décisions verrouillées

Nom de code : **sonar** (provisoire, renommable).
Statut : décisions prises le 2026-11-27 après entretien. Toute modification passe par un commit qui met ce fichier à jour **avant** le code.

## 1. Produit

Application musicale self-hosted : serveur chez l'utilisateur, clients qui s'y connectent, bibliothèque possédée + acquisition à la demande. Solo aujourd'hui, famille/amis plus tard.

Objectif différenciant : **gestion de playlists et de tags** plus puissante que Spotify/YouTube Music. Facettes, alias, multi-parents, requêtes sauvegardées, playlists hybrides, ajout rapide. Le reste (lecture, stream, scrobble) doit être irréprochable mais n'est pas le produit.

Non-objectifs : EQ/DSP, podcasts/audiobooks, social/partage public, multiroom, paroles, reco ML, gapless/crossfade (impossible en PWA, reporté à un client natif), mode clair.

## 2. Arène : deux backends, un contrat

- **Contrat d'abord** : OpenAPI + schéma DB + sémantique des requêtes + suite de tests de conformité HTTP. Gelé après revue, avant tout code applicatif.
- **Backend A** : TypeScript, Effect 4.1.7 (LTS), Node ≥ 22, SQLite, ffmpeg.
- **Backend B** : fork de Navidrome (Go) avec le moteur de tags greffé.
- Les deux exposent **exactement** le même contrat ; le client ne sait pas lequel il parle.
- Timebox **6 semaines** chacun, en parallèle. Puis mesure : correction/conformité 40 %, vitesse d'ajout de features tags 25 %, perf (p95, RAM, scan 10k) 20 %, écosystème/maintenabilité 15 %.
- Le perdant est **archivé** (branche morte), pas maintenu. Le contrat reste le juge : aucune feature ne vit hors contrat.
- **Version du contrat** : la seule source est `info.version` de `openapi.yaml`. Un ajout compatible incrémente la version mineure, une rupture la majeure. La 1.2.0 regroupe les ajouts de A2 (comptes famille), P5 (salons, fusions), B7 (réglages Subsonic) et P6 (mix hebdomadaire). P6 et B7 avaient été gelés sans changer la 1.1.0.

## 3. Stack client

- Effect UI (snapshot épinglé, voir [ADR-0013](../adr/0013-effect-ui.md)), Vite, composants et CSS maintenus dans Sonar.
- Client HTTP généré depuis OpenAPI, indépendant de l’implémentation du backend.
- PWA : `<audio>` + MediaSession, jamais WebAudio pour la lecture (iOS tue le WebAudio en arrière-plan). Premier octet audio servi par le backend, hors SSR.
- **FR uniquement** au départ, toutes les chaînes derrière des clés i18n (EN ajouté plus tard sans refactor).
- Machines d'état : les flux concurrents (transfert d'écoute, cycle d'acquisition, bascule hors-ligne, préchargement) décrivent leur graphe dans une machine explicite `@typeonce/effect-machine@0.48.0` (Effect-natif, Schema-first, version épinglée) plutôt que dans des unions de chaînes dispersées. Un flux sans minuteur, sans annulation et sans transition interdite ne mérite pas de machine ([ADR-0019](../adr/0019-machines-etat-xstate-effect.md), [spec P10](features/P10-machines-etat.md)).
- CarPlay : impossible en PWA. Nécessite une app iOS native + entitlement Apple → tranche S6+.

## 4. UI

Base retenue : **A — console dense** (Linear/Raycast).

- Desktop : rail de navigation, table dense, inspecteur à droite, file d'attente, palette **⌘K** pour tagger/ajouter en masse, multi-select.
- Téléphone : même modèle, coquille différente — lignes compactes (pochette, titre, chips), navigation basse (Bibliothèque / Recherche / Playlists / File), lecteur plein écran en bottom sheet, taggage par appui long.
- Taggage mobile **oui** (requis).
- Chips de filtres rapides permanentes : Nouveautés (ajouté < 14 j), Récent (sorti ≥ 2020), Vieux (< 2000), Remix, Live, Instrumental, Non taggé.
- Dark-only. Densité moyenne, typo système.

## 5. Bibliothèque et fichiers

- Arbre **géré** : `/library/<AlbumArtist>/<Year> - <Album>/<NN> <Title>.<ext>`.
- Ingestion par **hardlink** depuis l'inbox (copie si volume différent). Les originaux ne sont **jamais** déplacés ni supprimés.
- La **DB est la vérité** des tags riches (facettes, alias, multi-parents, provenance).
- À l'import, les champs standard (artist, album, title, year, track, genre) sont écrits dans les fichiers.
- Export JSON des tags riches, par album ou global, à la demande.
- Pochettes en cache dérivé, jamais comme source.

## 6. Tags et facettes

Facettes (colonnes typées, jamais des préfixes de chaîne) :

| Facette | Type | Source |
| --- | --- | --- |
| `genre` | enum supervisé + libre | manuel, auto |
| `mood` | enum | manuel, auto |
| `contexte` | enum (« soirée », « focus », « sport », « voiture »…) | manuel |
| `énergie` | 1–5 | manuel, estimé |
| `langue` | enum | auto, manuel |
| `époque` | décennie | dérivé de la date de sortie |
| `version` | `original, remix, live, edit, sped-up, slowed, instrumental, acapella, extended` | auto depuis titre/métadonnées, corrigeable |
| `bpm` | nombre | auto |
| `custom` | libre typé (texte/nombre/date) | manuel |

- Tags : **alias** (résolus à l'écriture), **parents multiples** (un tag porte des tags → multi-héritage, les parents substituent en recherche), couleur, masqué.
- **Provenance** de chaque assertion : `manual | album | artist | auto`, avec précédence **piste > album > artiste**. L'inspecteur affiche d'où vient chaque tag.
- Héritage résolu **à la requête**, jamais copié sur les pistes.
- Édition manuelle autorisée sur album et artiste, avec action explicite « appliquer aux pistes ».
- « recent » / « old » ne sont **pas** des tags : ce sont des filtres de date (date d'ajout par défaut, date de sortie en second). Un tag qui périme est un bug de modèle.
- Détection auto de `version` depuis le titre (`(Remix)`, `- Live`, `feat.`), toujours corrigeable et tracée comme `auto`.

## 7. Playlists

Trois modes :
- **manuel** (défaut) : contenu et ordre figés, comportement YouTube Music.
- **auto** : règle unique = requête sauvegardée sur facettes/dates ; insertion en fin ; retrait si le tag disparaît.
- **hybride** : règle + **pins** (forcés présents) + **exclusions** (forcées absentes) ; pins et exclusions gagnent toujours.
- « Geler » fige le contenu courant en manuel.
- Une piste peut appartenir à N playlists, manuellement et automatiquement.
- Déclencheurs automatiques restreints aux facettes `mood` et `contexte` (sinon 200 playlists par genre), mais une règle manuelle peut référencer n'importe quelle facette.

## 8. Langage de requête

DSL textuel canonique, constructeur visuel qui écrit ce DSL, vues sauvegardées :

```
genre:rap-fr contexte:soirée energie>=3 version:remix -langue:en
added<-30d released>=2020 bpm:120..140 special:untagged
sort:added- limit:100
```

- `facet:value`, `-facet:value`, AND implicite, OR explicite, parenthèses.
- Comparateurs numériques/date (`>=`, `<=`, `..`), dates relatives (`-30d`, `-1w`).
- Tri et limite. Alias résolus, parents substitués en recherche.
- Toute requête est à un clic de : « sauver comme playlist », « ajouter tout à X ».

## 9. Lecture, cache, acquisition

- Stream du possédé : original ou transcodage AAC 256 / Opus 160 selon capacité du client, à la volée, `Range`/`206`.
- Non-possédé : **cache éphémère LRU** (écoute complète, rien n'entre dans la bibliothèque) ; preview 30 s pendant qu'un job se prépare.
- Acquisition **explicite uniquement** : recherche distante → candidat → job → inbox → import hardlink.
- Sources, par priorité : **Qobuz > Deezer > YouTube**, fallback automatique. Comptes Qobuz et Deezer disponibles. Cache éphémère si la source échoue.
- Autoplay de fin de file : local uniquement, même `mood` + `contexte` d'abord, élargissement progressif (`énergie ±1`, genre voisin) après ~10 titres, exclusion des 50 dernières écoutes. Bouton « radio depuis ce son ».
- Offline : épinglage playlists/albums/pistes, AAC 256, **2 Go par défaut**, réglable 2/5/10/20 Go. Sur iOS, ITP peut purger le storage après 7 jours → best-effort assumé, re-téléchargement à la demande.

## 10. Comptes, sécurité, déploiement

- Auth maison en **Effect** : Argon2id (ou scrypt si Argon2 pose problème), sessions httpOnly, CSRF, rate limit. Better Auth seulement plus tard si passkeys/OAuth deviennent nécessaires (non Effect-native).
- v1 : **Tailscale uniquement**, aucune IP publique. Code sans hypothèse « localhost » : base URL configurable, `BlobStore` abstrait (disque local aujourd'hui, S3 demain), config par env.
- Schéma multi-utilisateur (`owner_id`) dès le départ : bibliothèque et tags **partagés**, playlists/compteurs/scrobbles **par utilisateur**.
- Déploiement : `docker compose` (OrbStack sur Mac aujourd'hui, Podman/NixOS plus tard) + mode natif pour le dev. MacBook Pro M2 Pro, 16 Go, 129 Go libres = machine de dev et hôte temporaire.
- Ops : migrations versionnées, backup testé, logs/traces corrélés, CI qui passe, accessibilité clavier.
- SQLite (backend Effect) : chaque connexion applique `journal_mode = WAL`, `synchronous = NORMAL`, `busy_timeout = 5000` et `foreign_keys = ON`, chacun dans sa propre instruction (une instruction multiple n'applique que le premier `PRAGMA`). `NORMAL` est le réglage recommandé par SQLite en WAL : une coupure de courant ou un arrêt brutal de l'hôte peut perdre les dernières transactions validées, jamais corrompre la base ; un simple crash du processus ne perd rien. La sauvegarde quotidienne couvre ce risque. Le fichier de base reste sur un disque local, ouvert par un seul serveur : WAL exige une mémoire partagée que NFS et SMB ne garantissent pas.

## 11. Intégrations

- Scrobble : Last.fm (clé/secret côté serveur, opt-in et session par utilisateur) + ListenBrainz (token simple). Historique importé si un export existe, sinon démarrage à zéro.
- Import YouTube Music : playlists + titres likés via `ytmusicapi`, résolution ISRC/MBID puis recherche floue, rapport des non-résolus, tag initial `legacy/ytmusic`.

## 12. Tranches

| Tranche | Contenu | Sortie vérifiable |
| --- | --- | --- |
| S1 | Socle : ingest, scan, métadonnées, DB, API, auth, stream range + transcode | bibliothèque indexée, stream mesuré, tests de conformité verts |
| S2 | Client : lecture, file, recherche, playlists manuelles, offline, MediaSession | écoute quotidienne possible sur Mac + téléphone |
| S3 | Tags/playlists : facettes, alias, multi-parents, DSL, playlists hybrides | workflow « rap-fr + soirée » de bout en bout |
| S4 | Acquisition : recherche distante, preview, jobs, import, dédoublonnage | « je cherche un son absent, je l'acquiers, il est dans la bibliothèque » |
| S5 | Intégrations/ops : scrobble, import YTM, backups, observabilité, i18n EN | usage quotidien réel, restauration testée |
| S6+ | Natif iOS/CarPlay, Android | plus tard |

Chaque tranche est livrée au niveau pro : types, Schema aux frontières, tests d'intégration des parcours critiques, CI verte, pas de perte de données, revue par captures.

## 13. Règles de travail

- Boucle Pocock : grill → glossaire + ADR → prototypes jetables → spec → tickets → implémentation ticket par ticket → review indépendante → rétro qui corrige le système. La boucle complète vit dans `AGENTS.md`.
- Le glossaire (`docs/glossary.md`) et les ADR (`docs/adr/`) sont mis à jour dans le même commit que le code qu'ils justifient.
- Le protocole d'arène vit dans `docs/spec/arena.md` : on fige **comment** on mesure avant de mesurer.
- Ne pas coder avant que le contrat soit gelé.
- Une feature n'existe que si elle est dans le contrat **et** couverte par la conformité.
- Deux backends ne partagent aucun code métier ; ils partagent le contrat et les tests.
- Le client Solid est le seul client v1 ; il ne parle qu'au contrat.
- Quatre couches de lint tournent dans `pnpm check` et en CI : structurel (ast-grep), sémantique et anti-slop (greffons Oxlint), typé (`@effect/tsgo`). Les versions de binaires sont épinglées dans le dépôt, pas empruntées à la machine ([ADR-0024](../adr/0024-lint-effect-quatre-couches.md)).
- Toute décision nouvelle met ce fichier à jour dans le même commit.

## 14. Ouvert

- Clé API + shared secret Last.fm (à créer avant le 2026-12-01, sinon Pro requis).
- Remote GitHub du repo et nom définitif.
- Export disponible pour l'import YouTube Music / historique Last.fm.
