# ADR-0027 — Mesurer la loudness hors du scan

Statut : accepté le 8 décembre 2026. Porte à double sens : le scan peut reprendre la mesure en ligne sans migration ni changement de contrat.

## Contexte

Le scan mesurait la loudness EBU R128 de chaque piste pendant sa phase d'analyse, par un `ffmpeg -af ebur128` qui décode le fichier entier. Deux mesures sur cette machine, même commande que le code :

| Corpus | `probeMillis` | dont `ffmpeg` | Total du scan |
| --- | --- | --- | --- |
| 2 000 WAV de 0,1 s (fixtures d'arène) | 26 335 ms | ~26 100 ms | 28 123 ms |
| 30 MP3 de 3 min (durée réelle) | 4 723 ms | ~4 630 ms | 4 760 ms |

La mesure occupe donc 94 % à 97 % du scan, et elle croît avec la **durée** du morceau, alors que le reste du scan (métadonnées, empreinte, écriture) croît avec le nombre de fichiers. À l'échelle d'une bibliothèque réelle, une piste de 3 minutes coûte environ 1,2 s de décodage pour 3 ms de métadonnées. La bibliothèque reste en outre indisponible pendant toute cette phase : le scan tient l'unique permis SQLite et le job n'est pas terminal.

## Décision

1. Le scan ne mesure plus la loudness. Il écrit la piste avec `loudness_lufs` et `loudness_peak_db` à `NULL`, et `updated_at` ne touche jamais ces deux colonnes : une piste déjà mesurée le reste.
2. Une tâche `backfill` séparée mesure les pistes dont `loudness_lufs IS NULL AND missing = 0`. Elle pagine par curseur d'`id`, par lots de 128, avec une concurrence de 8, met à jour `jobs.progress` à chaque lot, et se termine quand plus aucune piste ne reste.
3. Le job de scan est déclaré terminal dès la fin de l'indexation ; le backfill démarre ensuite, dans la même fibre d'arrière-plan, et possède son propre enregistrement `jobs`. `wait=true` et les clients qui interrogent `GET /jobs/:id` voient donc le scan terminé en secondes.
4. Trois déclencheurs : chaque scan HTTP ou Subsonic enchaîne le backfill ; le CLI `library:loudness` le lance à la demande ; un backfill déjà en cours n'est jamais doublé (`findRunningJob("backfill")`).
5. Une piste dont `ffmpeg` échoue garde `NULL` et reste candidate ; le curseur d'`id` garantit qu'un fichier illisible ne bloque pas la file et n'est pas réessayé dans le même passage.
6. Le type `backfill` existait déjà dans `JOB_KINDS` et dans le contrat : aucun changement d'`openapi.yaml`.

## Conséquences

- Le scan devient proportionnel au nombre de fichiers, plus à la durée totale. Mesuré : 4 760 ms → 129 ms sur 30 MP3 de 3 min ; 28 123 ms → 4 286 ms sur 2 000 WAV minuscules, où les frais fixes par fichier dominent.
- La bibliothèque est interrogeable pendant que la loudness se mesure. Un morceau écouté avant la fin du backfill n'a simplement pas de gain de normalisation : les deux consommateurs (`apps/web/src/lib/loudness.ts`, `subsonic/mapping.ts`) traitent déjà `null` comme « pas de gain ».
- Le coût total de l'analyse ne baisse pas, il se déplace : environ 1,2 s de CPU par piste de 3 minutes, désormais hors du chemin d'ingestion.
- Le backfill s'exécute pendant que l'utilisateur écoute ; la concurrence de 8 laisse des cœurs libres. Un lot prend quatre fois moins de temps à 16, au prix de la machine.
- Un import déclenché par `acquisition/` ne lance pas le backfill : la piste reste sans mesure jusqu'au scan suivant ou jusqu'à `library:loudness`.
- La mesure reste la même commande `ffmpeg`, donc les valeurs stockées ne changent pas.

## Alternatives écartées

- **Échantillonner 30 s de chaque piste** : 5× plus rapide, mais la valeur EBU R128 n'est plus celle du morceau ; les morceaux à dynamique croissante seraient mal normalisés.
- **`volumedetect`** : 3× plus rapide, mais ne donne ni LUFS ni pic vrai, et n'alimente donc pas la normalisation déjà livrée.
- **Mesurer à la première lecture** : déplace la latence sur l'utilisateur, et le client reçoit la piste avant le calcul.
- **Empreinte partielle du fichier** : le coût restant du scan (une lecture complète par piste pour `sha256`) pourrait passer à quelques kilo-octets, mais une empreinte partielle peut confondre deux fichiers différents et faire passer une piste pour un doublon. La déduplication est une porte à sens unique sur les données ; elle reste sur l'empreinte complète.
