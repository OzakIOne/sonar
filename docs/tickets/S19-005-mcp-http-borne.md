# Ticket S19-005 — Borner le transport HTTP MCP

Statut : à faire.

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
- Sans le correctif, les trois tests échouent.
- `pnpm check` vert.

## Commande de vérification

```bash
pnpm exec vitest run apps/mcp/src
```

## Hors périmètre

- L'authentification des clients MCP eux-mêmes.
- Le transport stdio.
