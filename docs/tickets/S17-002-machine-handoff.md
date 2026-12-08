# Ticket S17-002 — Machine du transfert d'écoute

Statut : fait. Correctif `7ab8f3c0`, exécution en `LocalMachine` vivant par `7a88bf08`. `lib/handoff-machine.ts` déclare `idle`, `offering`, `confirming`, `claiming`, `remote` et leurs transitions ; `handoff.ts` garde ses exports et délègue. `handoff-machine.test.ts` couvre le refus d'une transition interdite sans effet de bord, l'expiration au `TestClock`, le poll de 1,5 s, le backoff SSE de 3 s, la sortie d'une demande terminale et l'arrêt propre du scope au milieu d'un `claiming`. L'attribution unique d'une double confirmation n'est pas arbitrée par le client : le serveur et la conformité P4 la tiennent. L'e2e `device-handoff.spec.ts` passe et `player.test.ts` reste vert.

## Objectif

Remplacer les quatorze écritures de `phase:` dispersées dans `apps/web/src/lib/handoff.ts` par une machine qui possède le graphe, sans changer une seule fonction exportée du module.

## Hors périmètre

- Le cycle d'acquisition serveur (S17-003) et la bascule hors-ligne (S17-004).
- La synchronisation de la télécommande, des réglages et du minuteur.
- Toute évolution du contrat de transfert (`PlaybackOffered`, `PlaybackGranted`, `controlVersion`).

## Dépendances

- Ticket S17-001 (versions épinglées)
- [ADR-0015](../adr/0015-confirm-device-handoff.md), [spec P4](../spec/features/P4-device-handoff.md)
- `apps/web/src/lib/handoff.ts`, `apps/web/src/lib/player.ts` (`stopForHandoff`, `applyHandoffSnapshot`)

## Critères d'acceptation

1. `apps/web/src/lib/handoff-machine.ts` déclare les phases `idle`, `offering`, `confirming`, `claiming`, `remote` et leurs transitions ; `handoff.ts` garde ses exports et délègue.
2. Une transition interdite ne change pas d'état : `CONFIRM` depuis `idle` et `CLAIM` depuis `remote` sont refusés et testés, sans effet de bord sur la lecture.
3. L'échéance d'une offre passe par le `Clock` d'Effect : `TestClock.adjust` fait expirer une offre sans attente réelle, et l'expiration remet la phase à `idle` avec la notice attendue.
4. Une double confirmation de la même demande n'attribue le contrôle qu'une fois (règle d'ADR-0015), vérifié par un test qui envoie deux confirmations et compte les attributions.
5. Un arrêt de scope interrompt l'acteur et libère ce qu'il a acquis : un test ferme le scope au milieu d'un `claiming` et vérifie qu'aucune promesse ne reste pendante et qu'aucun effet ne continue.
6. Aucune machine instanciée dans une page Effect UI : le fichier machine vit dans `lib/`, et l'UI continue de lire l'`Atom` existant.
7. `apps/web/e2e/device-handoff.spec.ts` passe sans modification, et `player.test.ts` reste vert.

## Commande de vérification

```bash
pnpm lint && pnpm typecheck && pnpm test apps/web/src/lib/handoff.test.ts apps/web/src/lib/handoff-machine.test.ts apps/web/src/lib/player.test.ts && pnpm exec playwright test apps/web/e2e/device-handoff.spec.ts && pnpm fmt:check
```
