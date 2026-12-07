# Ticket S19-006 — Sérialiser les écritures du storage de plugin

Statut : à faire.

## Objectif

L'écriture du storage d'un plugin passe par un nom temporaire fixe, `<fichier>.tmp`, puis un `rename`. Deux écritures simultanées se disputent ce fichier et la seconde échoue en `ENOENT` ; un hook qui lit-modifie-écrit perd des écoutes.

## Constat

- `apps/server-effect/src/plugins/loader.ts` : le temporaire est `${file}.tmp`.
- `apps/server-effect/src/plugins/host.ts` : aucune sérialisation ni verrou autour de l'écriture.

## Règles

- Le temporaire porte un suffixe unique par écriture (`uuid`).
- Les écritures d'un même plugin sont sérialisées, de sorte qu'un enchaînement lire-modifier-écrire ne perde rien.
- Une écriture échouée ne laisse pas de temporaire derrière elle.
- Le fichier final reste lisible à tout instant : jamais d'état partiel.

## Critères d'acceptation

- Un test lance deux écritures concurrentes sur le même plugin et vérifie que les deux valeurs sont observables in fine, sans erreur remontée.
- Un test lance un enchaînement lire-modifier-écrire concurrent et vérifie qu'aucune écriture n'est perdue.
- Sans le correctif, le premier test échoue en `ENOENT` sur le `rename`.
- `pnpm check` vert.

## Commande de vérification

```bash
pnpm exec vitest run apps/server-effect/src/plugins
```

## Hors périmètre

- Le format du storage lui-même.
- Le scoping par utilisateur de l'état de plugin.
