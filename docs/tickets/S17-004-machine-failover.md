# Ticket S17-004 — Machine de bascule hors-ligne et de préchargement

Statut : fait. Correctif `2659cc81`, machine exécutée en `LocalMachine` vivant par le même changement que [S17-002](S17-002-machine-handoff.md). `lib/connectivity-machine.ts` modélise coupure, local disponible ou absent, boucle et reprise ; `connectivity-machine.test.ts` couvre la topologie `MachineTest.check`, le délai de trois secondes au `TestClock`, le portail captif qui laisse `navigator.onLine` à `true`, les trois transitions de la spec P8, une seule déclaration d'écoute par époque sur trois itérations, l'index de file immobile et l'absence d'écriture de `sonar.player.repeat`. Les e2e `offline-failover.spec.ts` et `preload.spec.ts` passent, `player.test.ts` reste vert.

## Objectif

Donner à la spec P8 un graphe explicite : époques de connectivité, piste jouable ou non, piste suivante locale ou non, boucle de la piste courante, retour du réseau. Aujourd'hui ces décisions vivent dans des conditions dispersées de `player.ts` et de la détection de connectivité.

## Hors périmètre

- Le réglage de la fenêtre de préchargement et le cache `sonar-preload-v1`, livrés par S16-001.
- La bannière hors-ligne et son prototype, livrés par S16-002.
- Les pistes non possédées et le transcodeur.
- La reprise de position entre deux pistes.

## Dépendances

- Tickets S16-001 et S16-002 implémentés ([spec P8](../spec/features/P8-preload-offline-failover.md))
- Ticket S17-001 (versions épinglées)
- [Spec P10](../spec/features/P10-machines-etat.md)
- Note : ce ticket démarre après S16-002, il ne le remplace pas. Tant que P8 n'est pas implémenté, il reste `blocked` avec cette condition, pas en cours.

## Critères d'acceptation

1. `apps/web/src/lib/connectivity-machine.ts` déclare les états de connectivité et de lecture hors-ligne : en ligne, coupure détectée, local disponible, local absent, boucle, reprise.
2. La détection combine événement `offline`, échec audio réel et délai de trois secondes sans octet ; un `navigator.onLine` menteur ne suffit pas à conclure que le réseau est là (test au `TestClock` sur le délai).
3. Trois transitions de la spec P8 deviennent des assertions de machine, pas des commentaires : piste entièrement tamponnée qui continue, piste non jouable mais locale qui bascule en conservant la position, piste absente du local qui met en pause avec bannière.
4. Une seule déclaration d'écoute par époque de connectivité : le test compte les écoutes pendant une boucle de trois itérations et en attend une.
5. L'index de file ne bouge pas pendant la boucle, et `sonar.player.repeat` n'est jamais écrit par la machine (vérifié sur le contenu du `localStorage`).
6. Le retour du réseau sort de la boucle au prochain passage de piste et relance la fenêtre de préchargement (assertion sur l'état, pas sur un délai).
7. `apps/web/e2e/offline-failover.spec.ts` et `apps/web/e2e/preload.spec.ts` passent, et `player.test.ts` reste vert.
8. Aucune machine instanciée dans une page Effect UI : la machine vit dans `lib/`, `player.ts` garde son API publique.

## Commande de vérification

```bash
pnpm lint && pnpm typecheck && pnpm test apps/web/src/lib/connectivity-machine.test.ts apps/web/src/lib/player.test.ts && pnpm test packages/web-e2e/test/offline-failover.test.ts packages/web-e2e/test/preload.test.ts && pnpm fmt:check
```
