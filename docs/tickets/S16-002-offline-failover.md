# Ticket S16-002 — Basculer sur le local quand le réseau tombe

Statut : fait. Correctif `9ba73bad`. `lib/connectivity.ts` combine `navigator.onLine`, les événements `online` et `offline`, l'échec audio et le délai de trois secondes sans octet. La lecture garde sa position sur une piste entièrement tamponnée, bascule en `blob:` sur une copie locale, met en pause avec la bannière **Hors ligne** sinon, et boucle la piste courante sans écrire `sonar.player.repeat` ni avancer l'index de file. `connectivity.test.ts`, `player.test.ts` et l'e2e `offline-failover.spec.ts` passent ; `pnpm check` vert le 8 décembre 2026 (152 fichiers, 1150 tests).

## Objectif

Détecter la perte de réseau pendant la lecture, continuer avec les octets locaux sans requête serveur, boucler la piste courante si aucune piste suivante n'est locale, et revenir au cours normal au retour du réseau.

## Hors périmètre

- Fenêtre de préchargement et réglage du cache (S16-001).
- Mise en cache de requêtes d'API autres que l'audio.
- Repli sur un autre serveur ou une autre qualité de flux.

## Dépendances

- [Spec P8 `Bascule hors-ligne](../spec/features/P8-preload-offline-failover.md#bascule-hors-ligne)
- Ticket S16-001 (`lib/preload.ts`)
- `apps/web/src/lib/player.ts` (`load`, `syncAudio`, `streamUrlFor`), `apps/web/src/lib/offline.ts`
- Prototype de la bannière hors-ligne dans `docs/prototypes/p8-offline-banner.html` si la variante n'est pas évidente ; ne pas coder une UI incertaine en dur.

## Critères d'acceptation

1. `lib/connectivity.ts` expose un flux de connectivité combinant `navigator.onLine`, l'événement `offline`/`online` et les échecs audio ; un `navigator.onLine` menteur (portail captif) ne suffit pas à conclure au réseau présent (tests avec horloge virtuelle sur le délai de 3 s).
2. Une piste en cours entièrement tamponnée continue à sa position : aucune bascule, aucune requête.
3. Une piste non jouable mais locale bascule sur son URL `blob:` en conservant la position à ±1 s, sans recharger la file ni MediaSession ; testé pour le cache Hors-ligne et pour le cache de préchargement.
4. Piste non jouable et absente du local : pause à la position courante, bannière **Hors ligne** avec **Réessayer**, aucune piste marquée sautée, aucun passage à la suivante.
5. Fin de piste sans réseau et suivante locale : la suivante démarre ; sinon boucle de la piste courante sans écrire `sonar.player.repeat` et sans faire avancer l'index de file.
6. Pendant la boucle, une seule déclaration d'écoute est émise par époque de connectivité, jamais une par itération (`player.test.ts` avec des écoutes injectées).
7. Au retour du réseau, la bannière disparaît, la boucle s'arrête au prochain passage de piste, la fenêtre de préchargement reprend ; état visible entièrement i18n FR/EN.
8. E2E : démarrer une lecture, couper le réseau au milieu de la piste, vérifier la continuité puis l'enchaînement local ; cas sans piste locale : la bannière apparaît et le temps écoulé continue d'avancer en boucle.

## Commande de vérification

```bash
pnpm lint && pnpm typecheck && pnpm test apps/web/src/lib/connectivity.test.ts apps/web/src/lib/player.test.ts && pnpm exec playwright test apps/web/e2e/offline-failover.spec.ts
```
