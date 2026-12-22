# ADR-0032 — Recommandations par ListenBrainz, identités par MusicBrainz

Statut : accepté le 21 décembre 2026. Porte à double sens : les deux services répondent en lecture sans identifiant serveur, rien n'est persisté hors du nom de compte ListenBrainz, et `SONAR_RECOMMENDATIONS_OFFLINE=1` coupe toute requête sortante sans toucher au contrat ni à la base.

## Contexte

Sonar sait déjà classer la bibliothèque d'un compte : le mix hebdomadaire utilise les écoutes et les tags locaux, la radio de similaires utilise les tags partagés et la co-occurrence de playlists. Ces deux classements ne sortent jamais du serveur, donc ils ne peuvent pas exprimer un goût qui n'est pas déjà écrit dans les tags : une bibliothèque peu taguée produit un mix pauvre, et une piste jamais écoutée n'a aucune chance d'être proposée.

ListenBrainz publie des recommandations par filtrage collaboratif à partir des écoutes réelles de ses membres, et des similarités calculées sur ces mêmes écoutes. MusicBrainz fournit l'identité canonique (identifiants d'enregistrement, d'artiste, de groupe de sorties) qui permet de relier une recommandation externe à un fichier local. Aucun des deux ne demande de clé d'API serveur : ListenBrainz exige un jeton **par membre** pour le dépôt d'écoutes, et son endpoint de recommandations est public.

## Décision

1. Une route unique, `GET /api/v1/recommendations?limit=`, rend une sélection de **pistes possédées** classée par des signaux externes. Aucune piste non possédée n'y entre : recommander suppose de pouvoir jouer.
2. Deux sources, essayées dans cet ordre, chacune étiquetée dans la réponse :
   - `collaborative_filtering` — `GET /1/cf/recommendation/user/{name}/recording` de ListenBrainz pour le compte lié. Le nom de compte n'est pas deviné : il vient de `/1/validate-token`, appelé au premier calcul puis conservé par compte.
   - `similar_recording` — `GET /similar-recordings/json` de ListenBrainz Labs, amorcé par les pistes possédées les plus écoutées du compte qui portent un identifiant d'enregistrement. Elle transmet à ListenBrainz des identifiants de morceaux écoutés : elle n'est donc interrogée que pour un compte qui a lié ListenBrainz et y envoie déjà ses écoutes. Un compte sans lien ne fait sortir aucune donnée d'écoute du serveur.
3. La correspondance avec la bibliothèque passe par `tracks.mbid`, puis, à défaut, par l'identité résolue : un enregistrement inconnu est décrit par MusicBrainz (`/ws/2/recording/{mbid}?inc=artist-credits`) ou par la réponse de Labs, puis rapproché d'une piste locale sur le titre et l'un de ses artistes, casse et espaces normalisés. Aucune écriture : les identifiants résolus restent en mémoire.
4. MusicBrainz n'a pas de données de similarité ; il n'est jamais consulté comme recommandeur. Il fournit l'identité et il partage **un seul budget d'une requête par seconde** avec la recherche distante ([ADR-0030](0030-recherche-tiers.md)), via un limiteur commun.
5. Exclusions : pistes manquantes, pistes déjà écoutées par le compte dans les 28 derniers jours, doublons. Le plafond, le nombre d'amorces et le nombre de résolutions d'identité par requête sont bornés ; une source en panne est sautée, et la route n'échoue que si **toutes** les sources sollicitées échouent (`503`).
6. Les écoutes déposées à ListenBrainz portent désormais les identifiants connus (enregistrement, sortie, artistes) et un `User-Agent` conforme : sans eux, la recommandation du compte ne progresse pas.

## Conséquences

- Le goût d'un compte quitte le serveur sous forme d'identifiants d'enregistrement, chez ListenBrainz, et le nom de compte ListenBrainz est conservé dans `user_settings`. C'est une fuite d'usage : vider `SONAR_RECOMMENDATIONS_OFFLINE=1` la supprime, la page retombe sur le mix local et la radio de similaires.
- Une bibliothèque sans identifiants MusicBrainz obtient peu de résultats par la première source : la seconde rattrape une partie par le titre et l'artiste, et les deux s'améliorent à mesure que les fichiers sont tagués.
- Le classement n'est pas reproductible hors ligne : à données locales identiques, deux appels peuvent différer parce que la source externe a changé. La réponse ne promet donc ni score comparable ni stabilité.
- Last.fm reste hors du chemin de recommandation : depuis le 1er décembre 2026 ses métadonnées demandent un abonnement Pro, et il n'est déjà pas activé par défaut.

## Alternatives écartées

- **Étendre le mix hebdomadaire** : il promet un classement local, stable et vérifiable sur les tags ; y injecter un signal réseau rendrait sa promesse fausse.
- **Utiliser `/1/metadata/lookup` de ListenBrainz pour résoudre les identités** : l'endpoint exige désormais un jeton, donc il ne marchait pas pour un compte non lié, là où MusicBrainz répond sans authentification.
- **Importer les playlists « Weekly Jams » et « Weekly Exploration »** : ce sont des listes de découvertes majoritairement absentes de la bibliothèque ; les importer remplirait une playlist vide de pistes non possédées.
- **Sonder Last.fm en repli** : clé Pro obligatoire depuis décembre 2026, et une similarité de plus ne justifie pas une deuxième intégration payante.
- **Stocker les recommandations en base** : un cache persistant ajouterait une migration et une purge pour un contenu qui périme en heures ; la mémoire du processus suffit.
