# Spec — P10 : Machines d'état explicites (S17-001 … S17-004)

Le projet décrit aujourd'hui ses flux concurrents par des unions de chaînes et des écritures dispersées. Cette tranche rend le graphe visible là où il manque, avec XState v6 beta hébergé par Effect ([ADR-0019](../../adr/0019-machines-etat-xstate-effect.md)), et laisse le reste du code tel quel.

## User stories

- En tant que développeur, je lis un fichier et je vois quelles transitions existent, lesquelles sont refusées, et ce qui les déclenche.
- En tant que développeur, je teste une échéance sans attendre trente secondes.
- En tant qu'auditeur, un transfert d'écoute confirmé deux fois ne démarre pas deux lectures, et une acquisition terminée ne peut pas repartir en téléchargement.
- En tant que relecteur, je vois une machine et un test qui la rougit quand une transition interdite passe.

## Règles métier

### Où une machine est admise

- **Critère** : au moins deux des traits suivants — minuteurs, annulation, régions parallèles, effets à ressources propres, protocole multi-étapes avec transitions interdites. En dessous, un champ de `Model` ou un `Ref` suffit et la revue le refuse.
- **Périmètre de la tranche** : le transfert d'écoute, le cycle d'acquisition serveur, la bascule hors-ligne de la spec P8, puis la lecture et le préchargement si les trois précédents tiennent.
- **Hors périmètre** : minuteur de sommeil, égaliseur, réglages, notifications, tout écran dont l'état tient dans un booléen.

### Conventions d'un module machine

- Un fichier par machine, kebab-case, dans `lib/` côté client et dans le domaine concerné côté serveur (`apps/server-effect/src/acquisition/lifecycle.ts`).
- La machine est un détail d'implémentation : le module garde son API publique existante. Aucun appelant n'importe `xstate` ni ne reçoit un snapshot brut.
- Les entrées et sorties passent par `Schema` aux frontières, comme partout ailleurs. Une machine n'accepte pas un `unknown` déguisé.
- L'hôte est le scope Effect : `createEffectActor` dans un `Effect.scoped` ou une `Layer`, jamais un `createActor` nu. Le scope qui se ferme arrête l'acteur et interrompt ses effets.
- Aucune machine instanciée dans un composant Effect UI. Le `Model` reste pur ; la machine vit dans `lib/` et publie par `@xstate/effect/atom` s'il faut un abonnement.
- Une transition interdite lève `EventRejectedError` ou ne change pas d'état. Elle n'est jamais absorbée en silence par un `on: { "*": ... }`.

### Tests

- Les tests portent sur le comportement public du module, jamais sur la forme interne d'un snapshot.
- Tout délai passe par `TestClock`. Un test qui attend réellement est refusé en revue.
- Chaque machine a un test qui fait échouer une transition interdite et un test qui vérifie que l'état terminal est absorbant.
- Les suites de conformité et les specs E2E existantes restent vertes : `pnpm conformance`, `apps/web/e2e/device-handoff.spec.ts`, `apps/web/e2e/offline-failover.spec.ts`.

### Versions et sortie

- `xstate@6.0.0-beta.10` et `@xstate/effect@1.0.0-beta.4`, épinglés sans caret, installés une seule fois par S17-001.
- Si la beta casse la CI deux fois sur la même cause, ou si `@xstate/effect` est abandonné, les machines repassent en table de transitions sans changer leur API publique.

## Hors périmètre

- Tout changement de `openapi.yaml` et toute évolution de la conformité : les machines sont des détails internes, le contrat observable ne bouge pas.
- Le backend Go : le fork Navidrome ne reçoit aucune machine. La contrainte SQL et la conformité restent sa seule règle de cycle de vie.
- Persistance de snapshots entre deux processus, restauration d'une machine après redémarrage.
- Remplacement du runtime Effect UI, des requêtes, des commandes ou de la navigation.
- Les règles oxlint amont de `@xstate/effect/oxlint` : activées seulement si S17-001 montre qu'elles cohabitent avec `tools/oxlint/effect-antislop.json`.

## Erreurs attendues

- Événement non admis dans l'état courant : `EventRejectedError` côté acteur, aucun changement de snapshot, aucun effet lancé.
- Envoi après arrêt de l'acteur ou fermeture du scope : `ActorStoppedError`, jamais une promesse pendante.
- Acteur démarré avec `createActor` de XState au lieu de `createEffectActor` : statut `error`, détecté par un test, jamais livré.
- `@xstate/effect` absent du registre ou pair incompatible : le ticket concerné reste `blocked`, la machine n'est pas écrite à moitié.
- Machine qui touche un service non fourni : échec au démarrage de l'acteur avec le nom du service manquant, pas un timeout muet.

## Ordre de livraison

1. **S17-001** — socle : versions épinglées, machine de démonstration, `TestClock`, delta de bundle, verdict oxlint.
2. **S17-002** — transfert d'écoute, la plus petite surface à graphe réel.
3. **S17-003** — cycle d'acquisition serveur, qui remplace la mise à jour non gardée.
4. **S17-004** — bascule hors-ligne, une fois la spec P8 implémentée.
