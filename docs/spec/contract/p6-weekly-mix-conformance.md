# Vérification du mix hebdomadaire P6

Le [brouillon](p6-weekly-mix.draft.yaml) est testé comme schéma, pas comme API exécutée. Les scénarios ci-dessous seront branchés sur le serveur et le client après le gel du contrat.

## Classement sur données isolées

Figer le temps au lundi 7 décembre 2026 à 00:00:00 UTC. Préparer un compte A avec deux pistes écoutées qui portent le genre `rock`, dont une hérite aussi de `calme`, et un compte B qui n'écoute que des pistes `jazz`. Répéter une écoute de A et rattacher `rock` à la fois à la piste et à son album : le poids de `rock` reste 2, celui de `calme` reste 1.

| Cas | Résultat attendu |
| --- | --- |
| Points et ordre | Chez A, un candidat `rock + calme` devance la piste `rock` seule, qui devance `calme` seule. À score égal, l'identifiant croissant fixe l'ordre. |
| Isolation | Le compte B voit seulement ses candidats `jazz`. Sans session, le serveur répond `401`. Aucun résultat ne contient de compte, de chemin local ni d'écoute brute. |
| Écoute négligeable | Ajouter une écoute sous le seuil local pour un tag tiers ne crée pas d'affinité. Une écoute valide non livrée à un service externe contribue normalement. |
| Bords de dates | Les bornes inférieures du profil (56 jours) et d'exclusion (28 jours) sont inclusives ; le lundi à minuit est exclu. Des représentations RFC 3339 du même instant ont le même effet. |
| Catalogue et volumes | Une piste manquante ou ajoutée après le début de la semaine est absente. La lecture du profil est limitée aux 1 000 dernières écoutes admissibles et le classement au pool de 2 000 candidats. Une piste déjà jouée dans les 28 jours est exclue même si son écoute est hors de l'échantillon. Au plus 30 identifiants distincts sont renvoyés. |
| États vides | Historique sans genre/humeur utilisable : `insufficient_signal`. Profil calculé mais aucune piste correspondante dans le pool : `no_candidate`. |
| Relecture privée | À données inchangées, deux GET donnent le même ordre. En réponse, `Cache-Control: private, no-store`. Le fichier servi ne doit annoncer la route qu'après le gel. |

## Navigation et audio

Dans deux sessions différentes, vérifier un résultat propre à chaque compte. Ouvrir le mix ne lance pas l'audio. **Lire le mix** enchaîne exactement les pistes proposées, dans l'ordre. Une perte réseau rend l'erreur visible et propose une relance ; elle n'est pas présentée comme une absence de recommandations.
