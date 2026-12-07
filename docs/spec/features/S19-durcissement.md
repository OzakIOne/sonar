# Spec — S19 : durcissement des findings P0 restés ouverts

Statut : **tranche close le 2026-12-07**. Les six findings sont fermés, un correctif par ticket : S19-001 `b9dfe47a`, S19-002 `e71b72cd`, S19-003 `14fd2162`, S19-004 `5a726a38`, S19-005 `048363b4`, S19-006 `fc5db45c`. Deux points de la spec ont bougé et sont notés dans leurs tickets : le recouvrement de pagination ne se reproduisait pas (SQLite départage les égalités par rowid), et le transport MCP évince la session la plus ancienne au lieu de répondre `429`.

## Objectif

La [review multi-skills du 28 novembre 2026](../../reviews/2026-11-28-multi-skill.md) a listé dix findings P0. Quatre agents les ont réaudités à HEAD le 7 décembre 2026 : trois sont fermés, un est partiellement fermé, six tiennent encore. Cette tranche ferme ces six-là, un ticket par finding, sans élargir le périmètre.

| Finding | État au 7 décembre | Ticket |
| --- | --- | --- |
| 10 — tri artiste faux en multi-artistes | ouvert | S19-001 |
| 9 — pagination non déterministe | ouvert | S19-002 |
| 6 — contrat `GET /plugins` violé | ouvert | S19-003 |
| 7 — MCP read-only mensonger | ouvert | S19-004 |
| 8 — MCP HTTP non borné | ouvert | S19-005 |
| 4 — écriture concurrente du storage plugin | ouvert | S19-006 |

Déjà fermés, revérifiés : export owner-only (finding 2), hooks détachés avec timeout (finding 3), whitelist stricte et manifeste validé par Schema (finding 5). Partiellement fermé : RBAC des actions de plugin (finding 1), owner-only global au lieu de rôles par action ; l'état reste partagé par plugin, ce qui est assumé et documenté dans `docs/plugins.md`.

## Règles métier

- Le tri `artist` d'une piste suit l'artiste principal : crédit de rôle `primary` à la position la plus basse, puis position la plus basse tous rôles confondus. Le nom d'un featuring alphabétiquement antérieur ne décide jamais de la place de la piste.
- Deux pages successives d'une même liste ne répètent ni ne sautent de piste. Tout tri se termine par un départage unique sur l'identifiant de la ligne.
- `GET /api/v1/plugins` respecte le contrat gelé : `limit` vaut au moins 1, et la requête d'action du client n'envoie pas `input: null` quand le schéma l'interdit.
- `SONAR_MCP_READ_ONLY=1` ne fait pas apparaître les outils d'écriture dans `tools/list`.
- Le transport HTTP MCP borne ses sessions par un plafond et une expiration, borne la taille du corps reçu, et se reconnecte au serveur sonar quand la session sonar a expiré.
- Deux écritures concurrentes du storage d'un même plugin ne perdent aucune écriture.

## Hors périmètre

- Rôles par action dans `plugin.json` : l'hôte reste owner-only pour les actions de plugin.
- Scoping par utilisateur de l'état de plugin : l'état reste partagé par plugin, conformément à `docs/plugins.md`.
- Findings P1 de la même review : `lastTitle`, `enabled`, navigation, N+1 de l'accueil, en-têtes de pochette, limite de corps HTTP sonar, rate limit login, setup transactionnel.

## Erreurs attendues

- Tri inconnu : `422 invalid_sort` (comportement inchangé).
- Corps MCP trop volumineux : `413` avec un message explicite, sans lecture complète en mémoire.
- Session MCP au-delà du plafond : `429` ou éviction de la plus ancienne, jamais une croissance illimitée.

## Vérification

`pnpm check`, puis `pnpm conformance` quand le contrat ou la surface HTTP bougent. Chaque ticket cite la commande qui rougit sans son correctif.
