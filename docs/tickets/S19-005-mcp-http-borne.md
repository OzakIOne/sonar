# Ticket S19-005 — Borner le transport HTTP MCP

Statut : fait. Correctif `048363b4`. `pnpm check` vert (152 fichiers, 1148 tests).

## Objectif

Le transport HTTP MCP garde une session par client dans une `Map` sans plafond ni expiration, lit un corps JSON de taille illimitée, et garde la session sonar obtenue au premier login : quand elle expire, chaque appel suivant reste en 401. Un client qui ouvre des sessions sans fermer fait croître la mémoire sans borne.

## Constat

- `apps/mcp/src/http.ts` : `sessions` est une `Map` sans TTL ni plafond ; `readBody` accumule le corps sans limite ; `transport.onclose` est le seul retrait.
- `apps/mcp/src/api.ts` : le login n'a lieu qu'une fois, aucun renvoi sur 401.

## Règles

- Toute session inactive depuis un délai fixé est retirée ; le plafond évince la plus ancienne, jamais la plus récente.
- Le corps reçu au-delà d'une taille fixée est refusé par `413` sans être bufferisé en entier.
- Un 401 du serveur sonar déclenche une reconnexion et un rejeu unique de la requête ; un second 401 est remonté tel quel.
- Les valeurs (délai, plafond, taille) sont des constantes nommées, pas des nombres en dur dispersés.

## Critères d'acceptation

- Un test ouvre plus de sessions que le plafond et vérifie que la plus ancienne est évincée et que le compte reste borné.
- Un test envoie un corps plus gros que la limite et obtient `413`.
- Un test simule une session sonar expirée et vérifie qu'un appel réussit après reconnexion, sans boucle quand le second login échoue.
- Sans le correctif, les cinq tests échouent : plafond et expiration répondent `400` au lieu de `404`, le gros corps répond `400` au lieu de `413`, et le 401 ne déclenche qu'un seul login au lieu de deux.
- `pnpm check` vert.

## Précisions de mise en œuvre

- Le transport sort de `http.ts` dans `http-server.ts` : `http.ts` ne garde que la lecture d'environnement, la connexion sonar et l'écoute. Sans ce découpage, aucun test ne pouvait atteindre le serveur, qui s'exécute au chargement du module.
- Les trois valeurs sont `SESSION_IDLE_TTL_MS` (30 min), `MAX_SESSIONS` (32) et `MAX_BODY_BYTES` (1 Mo). Le plafond et le délai sont injectables pour les tests, qui travaillent sur deux sessions et une seconde de délai plutôt que sur trente-deux.
- Le plafond évince la session dont le dernier usage est le plus ancien, pas la plus récemment ouverte.
- Le corps en dépassement n'est jamais accumulé : les morceaux sont jetés, la réponse `413` part, et le reste de la requête est consommé puis abandonné, pour que le client lise le statut au lieu d'un `EPIPE`.
- Le rejeu sur 401 est porté par `api.ts` : le login est refait à la main plutôt que par le client, sans quoi il passerait lui-même par le rejeu. Un login raté laisse remonter le 401 d'origine.

## Commande de vérification

```bash
pnpm exec vitest run apps/mcp/src
```

## Hors périmètre

- L'authentification des clients MCP eux-mêmes.
- Le transport stdio.
