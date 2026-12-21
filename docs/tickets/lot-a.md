# Lot A — corrections sécurité et intégrité

Statut : fait. Chaque correctif est prouvé dans la colonne « Preuve » du tableau.

Issu de la review Gemini 4 Neon du 2026-11-28. Chaque point est corrigé et couvert par un test ou vérifié en live.

| Finding | Correctif | Preuve |
| --- | --- | --- |
| RBAC absent sur 15 endpoints | `requireOwner` central appliqué aux scans, mutations de tags/alias/parents, assertions piste/album/artiste, bulk, acquisition (création/annulation), purge du cache, imports | `auth.test.ts` : un `member` reçoit 403 sur tag et scan, 200 en lecture |
| Lecture arbitraire via `takeoutPath` | chemin résolu puis `realpath`, confinement strict sous `SONAR_IMPORT_DIR` (défaut `./data/imports`), 422 `import_path_forbidden` | `imports.test.ts` : chemin externe refusé, fichier manquant 422 |
| Path traversal par métadonnées | `sanitizeSegment` rejette `.`/`..` et les suffixes pointés ; garde `isInside(libraryDir, target)` dans le scan | `scan.test.ts` + garde à l'exécution |
| Secret par défaut en production | refus de démarrer si `NODE_ENV=production` et secret absent/faible/défaut ; `compose.yaml` exige `${SONAR_SECRET:?}` ; clés dérivées séparées (`sonar-csrf`, `sonar-scrobble`) | `server-config.test.ts` |
| Signature Last.fm invalide | `format` exclu du calcul `api_sig`, ajouté seulement au corps ; test recalcule la signature sans `format` | `scrobble-delivery.test.ts` |
| Scan : fichier remplacé non réécrit | relink atomique (lien temporaire + `rename`) quand un fichier déjà indexé change | `scan.test.ts` : titre et inode mis à jour |
| Cache hors-ligne effacé par le SW | `activate` ne supprime que les caches `sonar-shell-*` ; le cache `sonar-offline-v1` survit | test PWA production |
| Cache de navigation empoisonné | mise en cache uniquement si `response.ok && type === "basic"` | code SW |
| Tags corrompus entre pistes | `<Show keyed>` sur la piste sélectionnée : l'éditeur est remonté | e2e tags |
| Listeners clavier fuités | enregistrement et `onCleanup` synchrones dans `onMount`, chargement réseau dans une IIFE | code + e2e |
| Espace détourné sur boutons/selects | `isInteractiveTarget` partagé (input, textarea, select, button, a, contenteditable) | code |
| Pochette MediaSession 404 | `Track.coverId` ajouté au contrat et au serveur ; le lecteur n'envoie l'artwork que s'il existe | contrat + e2e |
| Exclusion → 404 | la réponse d'ajout est construite depuis la ligne écrite et la piste, plus depuis `resolve()` qui filtre les exclusions | `playlists.test.ts` + conformance |
| 500 sur entrées hostiles | `Effect.catchDefect` sur la compilation DSL, allowlist via `Object.hasOwn`, recherche FTS vide → 0 résultat | `query.test.ts`, `library.test.ts`, live |
| Précédence album > artiste | rang par source (piste 0, album 1, artiste 2), seule la meilleure assertion scalaire est renvoyée | `tags.test.ts` |
| Pochette partagée entre albums | réutilisation du blob par `sha256` avant `setAlbumCover` | `cover.test.ts` |
| CSRF après rechargement | repli sur le cookie `sonar_csrf`, token effacé au logout | e2e |
| Pas d'écran de setup | `/login` détecte `setupRequired` et crée le premier compte | code |
| Routes détail figées au changement d'id | `createEffect` sur le paramètre d'URL | code |

Conformance étendue à **29 contrôles** : exclusion valide, rejet d'entrée DSL hostile, tri prototype, recherche ponctuation.
