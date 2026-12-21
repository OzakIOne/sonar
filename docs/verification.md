# Vérification — comment on prouve, pas ce qu'on a observé

Les résultats d'un run se citent dans le ticket ou le compte rendu, jamais dans ce fichier : un
journal de sorties vieillit au premier commit et devient faux sans que rien ne le signale.

## Contrôles locaux

```bash
pnpm check        # quatre couches de lint, typecheck, tests, format, contrat
pnpm e2e          # Playwright, backend jetable
pnpm e2e:pwa      # parcours PWA et service worker
pnpm check:full   # toute la CI : check, conformance, e2e, images Docker
```

`pnpm check:full` publie les conteneurs de fumée sur `SONAR_CHECK_WEB_PORT` (13300) et
`SONAR_CHECK_SERVER_PORT` (18300) ; l'e2e suit `SONAR_E2E_BACKEND_PORT` et `SONAR_E2E_WEB_PORT`.

## Conformance (juge du contrat)

Sans `SONAR_BASE_URL`, la suite génère les fixtures, démarre un backend jetable sur un port libre
et un dossier temporaire, joue tous les contrôles, puis arrête et nettoie :

```bash
pnpm conformance
```

Pour viser un autre backend, pointez `SONAR_BASE_URL` vers une instance jetable — **jamais** vers
l'instance déployée, la suite écrit des données de test :

```bash
SONAR_BASE_URL=http://127.0.0.1:19320 pnpm conformance
```

Le premier contrôle vérifie que `GET /openapi.json` est identique au contrat gelé.

## e2e (navigateur réel)

`pnpm e2e` démarre son propre backend. Les captures et rapports atterrissent dans
`test-results/` et `playwright-report/`, tous deux ignorés par git : joignez la capture au ticket,
pas le dossier.

Playwright ne garde que ce qu'un navigateur réel seul prouve : axe, service worker, export PNG,
CSS calculé, IME. Le reste (préchargement, bascule hors ligne, récap) tourne en scènes Sigil
dans `packages/web-e2e/test/`, avec `pnpm test`.

## Clients Subsonic réels

```bash
SONAR_BASE_URL=http://127.0.0.1:19922 scripts/subsonic-client-smoke.sh
```

Le script crée le propriétaire, scanne les fixtures, génère les mots de passe Subsonic et pilote
`/rest` avec deux bibliothèques clientes tierces épinglées (py-opensonic 11.0.0 et go-subsonic).
Il lui faut `uvx`, `nix`, `ffmpeg` et `ffprobe`.

Deux bugs vivent dans ces clients, pas chez nous : py-opensonic envoie `.view` en `POST` et
Feishin valide les réponses avec un schéma Zod trop strict. Une régression attribuée à un client
se vérifie donc avec un second client avant de toucher au serveur.

## Ce qui n'est PAS couvert

- Providers Qobuz/Deezer/YouTube : interfaces seules, `503 provider_unavailable`.
- Import réseau YouTube Music : export JSON uniquement.
- PWA sur Safari iOS.
- Last.fm réel : la livraison est couverte par un faux serveur HTTP.
- Applications Subsonic natives (Symfonium, Feishin, DSub, play:Sub, Supersonic) : une personne
  devant un appareil. Seules les bibliothèques tournent ici. Les 17 méthodes refusées répondent le
  code documenté dans `docs/spec/contract/subsonic.md`.
