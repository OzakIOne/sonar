# AGENTS.md — sonar

Serveur musical self-hosted : un backend `apps/server-effect` (TypeScript/Effect), un client
`apps/web` (Sigil) qui ne parle au backend que par le contrat OpenAPI, via
`@sonar/api-client`. Le différenciateur est le moteur de tags et de playlists, pas la plomberie
audio. Le vocabulaire du domaine vit dans `docs/glossary.md`.

## Sources de vérité

`docs/spec/01-domain.md` (sémantique) prime sur `docs/spec/contract/openapi.yaml` (surface HTTP),
qui prime sur `packages/contract/db/schema.sql` (schéma logique). Un désaccord se corrige dans le
même commit que le code qui l'a créé.

## Ce qu'aucun check ne peut décider

- Aucune perte de données : une migration est réversible ou sauvegardée. Supprimer un compte ou
  une bibliothèque est une porte à sens unique et demande une revue humaine.
- Les secrets vivent hors du dépôt (CLI `secret`) : ni fichier, ni test, ni log.
- Aucune hypothèse localhost : base URL, chemins de stockage et secrets viennent de la config.
- Une dépendance ajoutée est justifiée dans l'ADR ou le ticket qui la demande.
- Une route qui touche des données personnelles ou des permissions passe une revue humaine.

## Méthode

Une tranche : grill (une question à la fois, avec une réponse recommandée) → ADR si la décision
est coûteuse à inverser → spec dans `docs/spec/features/` → un ticket exécutable par agent dans
`docs/tickets/` → implémentation → revue par un agent qui n'a pas écrit le code. Après la tranche,
la correction atterrit dans un check, pas dans une consigne de plus.

## Vérification

`pnpm check` (quatre couches de lint, typage, Vitest, format, contrat) puis `pnpm conformance`
contre un backend réel. Une tâche n'est finie que si la sortie observée est citée ; « ça marche »
sans commande n'est pas une preuve.

## Historique

`jj` uniquement, jamais `git`. Une branche publiée ne se force jamais : les corrections sont de
nouveaux commits. Messages : `type(scope): impératif`, sans emoji ni point final.

## Ce qu'une machine vérifie déjà

| Règle | Vérifié par |
| --- | --- |
| Pas de `as`, `!`, `any` ; SQL au repository, gardes HTTP et actions de plugin partagées ; Effect natif | `pnpm lint`, `tools/oxlint/`, `tools/ast-grep/` |
| Valeurs de `css.class` statiques, extraites au build | `tools/ast-grep/` |
| Fichiers kebab-case, client sans import serveur, texte visible par l'i18n | `scripts/code-conventions.test.ts` |
| Contrat OpenAPI = fichier gelé ; liens de docs ; tickets ; Dockerfiles | `scripts/check-contract.rb`, `scripts/{docs-links,tickets,dockerfiles}.test.ts` |
| Variables et scripts cités dans les docs | `scripts/docs-claims.test.ts` |
| Instructions courtes, référencées, à jour | `scripts/agent-instructions.test.ts` |
| Fichier ≤ 800 lignes, sinon baseline qui baisse | `scripts/file-length.test.ts` |
