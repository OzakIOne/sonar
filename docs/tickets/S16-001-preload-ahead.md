# Ticket S16-001 — Précharger une fenêtre de pistes à l'avance

Statut : fait. Correctif `d64be8ce`. `lib/preload.ts` tient le cache `sonar-preload-v1` (`ensure`, `url`, `clear`, concurrence 1, éviction au delà de la fenêtre plus deux entrées), `lib/preload-window.ts` calcule la fenêtre en pistes ou en minutes, et **Précharger la suite** persiste dans `sonar.player.preload` avec repli sur trois pistes. `preload.test.ts` couvre la sérialisation, l'abandon sur nouvelle génération, `QuotaExceededError` silencieux, la purge à la déconnexion et l'absence de `caches` ; `preload-window.test.ts`, `player.test.ts`, `settings-panels.test.ts` et l'e2e `preload.spec.ts` passent. `pnpm check` vert le 8 décembre 2026 : 152 fichiers, 1150 tests, contrat 1.2.0 valide.

## Objectif

Réglage **Précharger la suite** dans **Réglages → Lecture** et fenêtre glissante de pistes dont les octets audio sont gardés localement avant la lecture.

## Hors périmètre

- Bascule hors-ligne, boucle et bannière (S16-002).
- Préchargement des pistes non possédées.
- Tout changement d'`openapi.yaml`.

## Dépendances

- [Spec P8](../spec/features/P8-preload-offline-failover.md)
- [ADR-0023 — cache de préchargement privé](../adr/0023-preload-cache-prive.md)
- `apps/web/src/lib/offline.ts` (motif `caches`, `OfflineLockedError`), `apps/web/src/lib/player.ts` (`streamUrlFor`, `preloadNext`, `preloadGeneration`)
- `apps/web/src/lib/player-storage.ts`, `apps/web/src/effect-pages/settings-transitions.ts` (réglages de lecture), `packages/i18n/src/catalogs/settings.ts`

## Critères d'acceptation

1. `lib/preload.ts` expose un cache `sonar-preload-v1` avec `ensure(tracks)`, `url(trackId)`, `clear()` : écriture d'une entrée `download` par piste, fenêtre + 2 entrées au plus, éviction des plus anciennes, concurrence 1, abandon sur invalidation.
2. `lib/player-storage.ts` expose `PRELOAD_KEY = "sonar.player.preload"`, décodage Schema tolérant, défaut `{ unit: "tracks", value: 3 }`, bornes pistes `0..10` et minutes `0..60` ; un test couvre valeur corrompue, valeur négative et valeur hors borne.
3. `lib/preload-window.ts` calcule les pistes à précharger depuis la file et la position, dans les deux unités, sans dépasser la fin de file et en excluant les pistes déjà présentes dans `offline` ; fonction pure testée.
4. `streamUrlFor` résout dans l'ordre préchargement, Hors-ligne, flux HTTP, et la bascule de file invalide la génération de préchargement en cours (`player.test.ts`).
5. Réglage **Précharger la suite** avec choix de l'unité (pistes/minutes) et valeur, libellés FR via les clés `settings.preload.*`, valeur persistée relue au rechargement.
6. `signOut` purge `sonar-preload-v1` ; le préchargement n'apparaît ni dans la page **Hors-ligne** ni dans l'usage affiché.
7. `QuotaExceededError` : la fenêtre se réduit, aucun message d'erreur, la lecture continue (test avec un `caches` en échec injecté).
8. E2E : avec une fenêtre de 2 pistes, lancer la lecture puis vérifier que la piste suivante démarre sans requête réseau (`context.setOffline(true)` entre les deux).

## Commande de vérification

```bash
pnpm lint && pnpm typecheck && pnpm test apps/web/src/lib/preload.test.ts apps/web/src/lib/preload-window.test.ts apps/web/src/lib/player.test.ts apps/web/src/effect-pages/settings-panels.test.ts && pnpm exec playwright test apps/web/e2e/preload.spec.ts
```
