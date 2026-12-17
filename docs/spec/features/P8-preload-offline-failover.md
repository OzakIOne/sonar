# Spec — P8 : Préchargement à l'avance et bascule hors-ligne (S16-001, S16-002)

Statut : **tranche close le 2026-12-08**. S16-001 `d64be8ce` (cache `sonar-preload-v1`, fenêtre, réglage) et S16-002 `9ba73bad` (bascule locale, bannière, boucle temporaire) sont livrés sur `main`, puis S17-004 `2659cc81` a porté la bascule dans une machine explicite. `pnpm check` vert (152 fichiers, 1150 tests) et e2e `preload.spec.ts` et `offline-failover.spec.ts` verts le même jour.

Le lecteur ne prépare aujourd'hui qu'une seule piste (double platine, spec P3) et s'arrête net quand le réseau tombe : une piste absente du Hors-ligne n'a aucun octet local. Cette tranche garde `N` pistes (ou `N` minutes) d'avance et fait continuer la lecture avec les octets déjà là.

## User stories

- En tant qu'auditeur, je règle combien de pistes — ou combien de minutes — le lecteur garde d'avance, pour que la piste suivante démarre sans attente réseau.
- En tant qu'auditeur dans le train, quand le réseau tombe, la piste en cours continue à sa position et le lecteur enchaîne les pistes déjà préchargées.
- Si aucune piste suivante n'est locale, je préfère entendre la piste en cours en boucle plutôt qu'un silence, et je veux le savoir à l'écran.
- Au retour du réseau, la lecture reprend son cours normal sans action de ma part.

## Règles métier

### Fenêtre de préchargement

- **Réglage** `preloadAhead` dans **Réglages → Lecture**, persisté en `localStorage` sous `sonar.player.preload` (JSON `{ "tracks": number, "minutes": number }`). Défaut `{ "tracks": 3, "minutes": 5 }` ; `tracks: 0` et `minutes: 0` désactivent. Bornes : pistes `0..10`, minutes `0..60`. L'ancien format `{ "unit": "tracks" | "minutes", "value": number }` est migré en seuil équivalent sur son unité, l'autre seuil à `0`.
- **Cache dédié** : le préchargement remplit `sonar-preload-v1` (Cache Storage), distinct de `sonar-offline-v1`. Une entrée par URL `GET /api/v1/download/{trackId}`. La nature, l'éviction et le cycle de vie de ce cache sont fixés par [ADR-0023](../../adr/0023-preload-cache-prive.md).
- **Fenêtre calculée** depuis la position dans la file avec une condition OU : les pistes suivantes sont retenues tant que le nombre de pistes d'avance est inférieur au seuil `tracks` ou que la durée cumulée reste inférieure au seuil `minutes`. La fenêtre couvre donc au moins l'un et l'autre des deux seuils actifs. Jamais au-delà de la fin de la file, jamais une piste déjà présente en Hors-ligne (le cache hors-ligne suffit, aucune copie).
- **Concurrence 1** : un seul préchargement à la fois, en série. Toute action manuelle (piste suivante/précédente, saut, nouvelle file, réordonnancement, changement de compte) invalide la génération en cours et abandonne ce qui reste.
- **Budget** : au plus la fenêtre + 2 entrées ; les entrées sorties de la fenêtre sont évincées de la plus ancienne à la plus récente.
- **Résolution d'URL** : préchargement, puis Hors-ligne, puis flux HTTP. Une piste servie depuis le préchargement ne fait aucune requête réseau au démarrage.
- Le cache de préchargement n'apparaît jamais dans **Hors-ligne**, n'entre pas dans l'usage affiché, et est purgé à la déconnexion.

### Bascule hors-ligne

- **Détection** : événement `offline`, ou échec réseau d'une requête audio (erreur de l'élément, `Range` refusé, aucun octet reçu pendant 3 s) alors que `navigator.onLine` vaut `true` — portail captif. `navigator.onLine` seul ne déclenche rien.
- **Piste en cours entièrement tamponnée** : elle continue à sa position. Aucun changement.
- **Piste en cours non jouable mais locale** (Hors-ligne ou préchargement) : bascule immédiate sur l'URL `blob:`, position conservée à ±1 s, MediaSession et file inchangées, aucune requête serveur.
- **Piste en cours non jouable et absente du local** : la lecture reste en pause à la position courante, une bannière **Hors ligne** propose **Réessayer**, et aucune piste n'est marquée comme sautée.
- **Fin de piste sans réseau** : la suivante démarre si elle est locale ; sinon le lecteur boucle la piste courante (comportement équivalent à `repeat: "one"`, sans écrire le réglage persisté) jusqu'au retour du réseau, en gardant l'index de file.
- **Pendant la boucle** : une seule déclaration d'écoute par époque de connectivité, jamais une par itération ; l'index de file ne bouge pas ; la bannière reste visible.
- **Retour du réseau** (`online` ou premier octet reçu) : la bannière disparaît, la boucle temporaire s'arrête au prochain passage de piste, la fenêtre de préchargement se remplit à nouveau.

## Hors périmètre

- Tout changement de contrat HTTP : `download` et `stream` existants suffisent, `openapi.yaml` et la conformité restent inchangés.
- Préchargement pendant une lecture hors-ligne verrouillée par une déconnexion — le cache est purgé, rien à précharger.
- Pistes non possédées (`remote stream`) : la fenêtre ne précharge que des pistes possédées.
- Téléchargement automatique permanent d'albums ou de playlists : c'est **Garder hors-ligne**, explicite.
- Reprise exacte d'une piste partiellement tamponnée après une coupure, et reprise de position entre deux pistes.

## Erreurs attendues

- Réglage corrompu ou hors bornes : repli sur `3` pistes.
- `QuotaExceededError` pendant le préchargement : fenêtre réduite à ce qui tient, lecture normale, aucune erreur visible.
- Préchargement en échec (`404`, `500`, corps vide) : la piste sort de la fenêtre, la lecture continue sans elle.
- `caches` absent ou service worker désactivé : pas de préchargement ni de bascule locale ; la bannière reste le seul recours.
- Déconnexion pendant un préchargement : le cache est purgé, les écritures en cours sont abandonnées et `OfflineLockedError` est respectée.

## Ordre de livraison

1. **S16-001** — fenêtre de préchargement, cache et réglage.
2. **S16-002** — bascule hors-ligne, boucle et bannière, qui consomme le cache de S16-001.
