# Ticket S18-005 — Client HTTP : redirections, délai, fenêtre

Statut : fait. Correctif `f0842bdf`. Revérifié le 7 décembre 2026 sur le code en place par trois relecteurs indépendants : `pnpm check` vert (148 fichiers, 1127 tests) et `pnpm conformance` à 55/55 ; la surface morte `getJson` est retirée en `cc59d4e0`.

## Objectif

La garde d'hôte de [S18-001](S18-001-streamrip-correctifs-audit.md) ne couvre que le premier saut. Node suit les redirections tout seul, donc une URL de partage (`dzr.page.link`, `on.soundcloud.com`) ramène encore la requête vers une adresse interne.

## Constat

| # | Symptôme | Fichier |
| --- | --- | --- |
| 1 | `fetch` suit les redirections sans `redirect: "manual"` ni revalidation d'hôte : l'hôte canonique n'est vérifié qu'au saut 0 | `src/http-client.ts:261` |
| 2 | `downloadToFile` ouvre, écrit et ferme via `Effect.promise` et la lecture du flux est hors du délai : une erreur disque est un défaut, une lecture bloquée bloque pour toujours | `src/http-client.ts:376`-`:391` |
| 3 | `verifySslWarningEmitted` est un état de module « une seule fois », jamais réinitialisé par couche : rejouer la même forme que le cache d'identifiants supprimé | `src/http-client.ts:159` |
| 4 | La fenêtre de débit est fixe de 60 s et repart sur une frontière d'horloge : deux fois `requestsPerMinute` peuvent passer à cheval sur la frontière | `src/http-client.ts:196`-`:215` |
| 5 | `getJson` n'a aucun appelant : les huit appels fournisseurs passent par `getJsonValue` | `src/http-client.ts:337` |

## Correctif attendu

1. Boucle de redirection manuelle, cinq sauts au plus, chaque `Location` revalidée contre `PROVIDER_HOSTS` (importer depuis `src/parse-url.ts`, ne pas modifier ce fichier) ; une cible hors liste est refusée sans requête.
2. `downloadToFile` en `Effect.tryPromise` avec `HttpClientError`, et un délai qui couvre la lecture complète du corps, pas seulement l'ouverture.
3. Le drapeau « avertissement SSL déjà émis » vit dans la couche, pas dans le module.
4. Compter les requêtes dans une fenêtre glissante de 60 s, ou documenter la frontière comme assumée et tester qu'une rafale de `2 × requestsPerMinute` ne passe pas.

## Hors périmètre

- Décoder chaque charge fournisseur par un `Schema` : les huit appels lisent encore le JSON par `asRecord`. C'est un chantier de modèle, pas un correctif de client HTTP.
- `verifySsl: false` accepté puis ignoré : décision produit, pas un bug de client HTTP.

## Critères d'acceptation

1. Un test sert une 302 vers une adresse hors liste et exige un refus sans second appel.
2. Un test sert une 302 vers un hôte autorisé et exige le suivi.
3. Un test sert un corps qui s'arrête avant la fin et exige une erreur typée, pas une attente infinie.
4. Un test exige `requestsPerMinute` octrois au plus sur une fenêtre glissante.
5. `pnpm exec vitest run plugins/streamrip/src/http-client.test.ts` vert.

## Commande de vérification

```bash
pnpm exec vitest run plugins/streamrip/src/http-client.test.ts
```
