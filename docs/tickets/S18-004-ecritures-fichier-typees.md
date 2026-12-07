# Ticket S18-004 — Écritures fichier typées et reprise après arrêt

Statut : fait. Correctif `13af0ee7`. Revérifié le 7 décembre 2026 sur le code en place par trois relecteurs indépendants : `pnpm check` vert (148 fichiers, 1127 tests) et `pnpm conformance` à 55/55.

## Objectif

Le correctif de la cause racine ([S18-001](S18-001-streamrip-correctifs-audit.md)) n'est complet que si l'échec fs arrive dans le canal d'erreur typé. Aujourd'hui `Effect.promise` le transforme en défaut, qui traverse les `Effect.catch` chargés d'écrire `failed_downloads`.

## Constat

| # | Symptôme | Preuve | Fichier |
| --- | --- | --- | --- |
| 1 | Une erreur fs (`ENAMETOOLONG`, `EACCES`, disque plein) devient un défaut : `Effect.catch` ne la voit pas, aucune ligne `failed_downloads`, et un `Effect.forEach` d'album abandonne les pistes restantes | sonde : un `Effect.promise` rejeté traverse `Effect.catch` jusqu'au défaut | `src/media.ts:199`, `:224` ; `src/converter.ts:80`, `:105`-`:109` ; `src/artwork.ts` |
| 2 | `Downloadable.size` est calculé par chaque fournisseur et jamais lu : un corps tronqué est tagué et enregistré `done` | lecture | `src/media.ts:232`, `src/downloadable.ts:36` |
| 3 | Aucun gestionnaire de signal ni balayage des `.part` : un SIGINT ou SIGKILL laisse `<nom>.part.<ext>` et `streamrip-*` dans `/tmp` pour toujours | grep : aucun `process.on`, aucun `SIGINT` | `src/runtime.ts`, `src/media.ts` |
| 4 | `tagFile` rend `void` quand aucune paire n'est construite (conteneur non mappé, ou tous les tags exclus), donc le fichier est renommé et enregistré `done` sans un seul tag et sans trace | lecture | `src/tagger.ts:185` |
| 5 | Une pochette en échec rend `embedPath: null` sans erreur ni log | lecture | `src/artwork.ts:88`-`:110` |

## Correctif attendu

1. Chaque appel fs de ces quatre fichiers passe par `Effect.tryPromise` avec `MediaError` ou `ConvertError` selon le module. Aucun `Effect.promise` sur une opération faillible ne reste.
2. Comparer les octets reçus à `Downloadable.size` quand il est > 0, avant de taguer ; écart = échec, pas `done`.
3. Balayer `*.part.*` du dossier de téléchargement au démarrage d'un run et supprimer les restes, en loguant le nombre. Installer un `SIGINT` qui interrompt la fibre en cours via le scope unique du runtime.
4. `tagFile` échoue sur un conteneur non mappé au lieu de rendre silencieusement.
5. Une pochette en échec est loguée avec la raison.

## Hors périmètre

- `conversion.removeSource` n'est plus vrai qu'en test : la suppression de l'option est cosmétique et attend un ticket séparé.
- Le nettoyage des `streamrip-*` déjà présents dans `/tmp` chez un utilisateur : le balayage ne couvre que le dossier de téléchargement.

## Critères d'acceptation

1. Un test provoque un échec fs (dossier non inscriptible ou nom trop long) et exige une ligne `failed_downloads` plus aucune ligne `downloads`.
2. Un test sert un corps plus court que `size` et exige un échec, pas `done`.
3. Un test pose un `.part` dans le dossier et exige sa disparition au démarrage.
4. Un test exige l'échec de `tagFile` sur un conteneur non mappé.
5. `pnpm exec vitest run plugins/streamrip/src/media.test.ts plugins/streamrip/src/converter.test.ts plugins/streamrip/src/tagger.test.ts plugins/streamrip/src/artwork.test.ts` vert.

## Commande de vérification

```bash
pnpm exec vitest run plugins/streamrip/src/media.test.ts plugins/streamrip/src/converter.test.ts plugins/streamrip/src/tagger.test.ts plugins/streamrip/src/artwork.test.ts
```
