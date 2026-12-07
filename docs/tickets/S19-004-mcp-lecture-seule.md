# Ticket S19-004 — Ne pas annoncer les outils d'écriture en lecture seule

Statut : fait. Correctif `5a726a38`. `pnpm check` vert (150 fichiers, 1143 tests).

## Objectif

Avec `SONAR_MCP_READ_ONLY=1`, le serveur MCP enregistre quand même les six outils d'écriture dans `tools/list` et ne les refuse qu'à l'exécution, alors que le README annonce qu'il « n'expose que les outils de lecture ». Un client qui construit son interface sur `tools/list` propose donc des actions qui échoueront.

## Constat

- `apps/mcp/src/server.ts` : les outils d'écriture sont enregistrés inconditionnellement ; six sites vérifient `readOnly` au moment de l'appel.
- `apps/mcp/README.md` : affirme que seuls les outils de lecture sont exposés.
- Aucun test ne lit `tools/list`.

## Règles

- En lecture seule, les outils d'écriture ne sont pas enregistrés du tout : une liste construite par `tools/list` ne les contient pas.
- Le drapeau se lit une fois au démarrage ; un client déjà connecté garde la liste qu'il a reçue.
- Un appel direct à un outil d'écriture par un client qui aurait mis la liste en cache renvoie toujours une erreur explicite, sans écriture.

## Critères d'acceptation

- Un test démarre le serveur avec `readOnly: true` et vérifie l'absence des outils d'écriture dans `tools/list`.
- Le même test démarre sans le drapeau et vérifie leur présence.
- Sans le correctif, le premier test échoue en listant les outils d'écriture.
- `pnpm check` vert.

## Précisions de mise en œuvre

- Le drapeau est lu au moment de la construction du serveur : chaque enregistrement d'outil d'écriture est simplement sauté, sans outil factice ni refus différé. Un client qui garde une liste en cache reçoit donc l'erreur « outil inconnu » du SDK, qui n'écrit rien.
- Le test lit `tools/list` par un vrai client MCP en transport mémoire, comme le reste de l'intégration : il vérifie l'absence des six outils d'écriture, la présence des outils de lecture, et qu'un appel direct à `create_tag` échoue sans créer le tag.

## Commande de vérification

```bash
pnpm exec vitest run apps/server-effect/src/http/mcp.integration.test.ts
```

## Hors périmètre

- Les quotas ou permissions par outil.
- Le mode HTTP, traité par S19-005.
