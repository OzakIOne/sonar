# ADR-0040 — Jetons d'API personnels

Statut : accepté le 24 décembre 2026, puis étendu le même jour à toute l'API (`full`, `SONAR_API_TOKEN`) à la demande du propriétaire du projet. Revue des permissions validée par le propriétaire du projet le 2026-12-26. Porte à double sens : annuler `24_full_api_tokens` efface les jetons `full` et garde les autres ; annuler `23_api_tokens` efface tous les jetons. Durci par [ADR-0041](0041-durcir-les-jetons.md).

## Contexte

L'API est typée et documentée par le contrat, mais seule une session cookie avec CSRF l'ouvrait. Un script devait donc garder le mot de passe du compte. `SONAR_API_TOKEN` agit comme le propriétaire sur quelques opérations du serveur (scan, dossiers, fédération), et le mot de passe Subsonic n'ouvre que `/rest`.

## Décision

1. Un compte crée des **jetons personnels**, nommés, avec une portée et une durée. `read` lit ; `write` lit et modifie la bibliothèque ; `full` fait tout ce que fait le compte, réglages, comptes, acquisitions et jetons compris.
2. Un jeton agit **comme son compte, jamais plus** : le rôle est relu à chaque requête. Un membre avec `write` ne peut pas ce que sa session ne peut pas.
3. Une route exige **`full` par défaut**. Le contrat déclare celles qui se contentent de `read` ou de `write`. Trois cas restent hors jeton : les routes publiques, celles des serveurs reliés et `POST /auth/logout`, qui n'a de sens que pour une session. `SONAR_API_TOKEN` ouvre les mêmes routes, au nom du propriétaire. Avant la création du compte propriétaire, il n'a personne au nom de qui agir : les routes réservées au propriétaire, réglages des intégrations compris, répondent `401` ; seules les opérations du serveur (scan, dossiers, fédération) restent ouvertes.
4. La valeur commence par `sonar_pat_`, porte 256 bits d'aléa et n'est affichée qu'à la création. La base ne garde que son empreinte.
5. Un jeton voyage dans `Authorization: Bearer`, jamais dans l'URL. Il dispense du CSRF, car un navigateur ne l'envoie pas de lui-même. S'il est présent, le cookie est ignoré.
6. Changer ou réinitialiser le mot de passe révoque les jetons du compte, comme le mot de passe Subsonic.
7. Un lecteur enregistré par un jeton est lié à ce jeton : révoquer le jeton, ou le laisser expirer, coupe le lecteur et son flux d'événements.
8. Le serveur sert une page lisible du contrat sur `/api/docs`, sans script ni dépendance.

## Conséquences

- Un test compare le contrat au serveur, opération par opération : une route ouverte aux jetons sans le déclarer, ou l'inverse, le fait échouer.
- Un jeton `full` ou `SONAR_API_TOKEN` volé vaut le compte entier : il peut créer d'autres jetons, qui survivent à sa révocation. En cas de fuite, changer le mot de passe révoque tous les jetons du compte. Changer le mot de passe demande toujours l'actuel.
- Les jetons `read` et `write` déjà créés ne gagnent aucun droit.
- Une balise `<audio>` ne peut pas envoyer de jeton : une application web tierce télécharge le flux avec `fetch`.
- `/api/docs` et `/openapi.json` sont publics. Ils décrivent le logiciel, pas la bibliothèque.

## Alternatives écartées

- **OAuth** : écrans de consentement et enregistrement d'applications, disproportionnés pour un serveur familial.
- **Fermer les réglages et les comptes aux jetons** : choix initial, abandonné parce qu'un script doit pouvoir faire tout ce que fait l'interface.
- **Une portée par ressource** : plus de choix à comprendre, sans besoin constaté. Ajouter une portée reste compatible.
- **Swagger UI ou Scalar** : une dépendance ou un script tiers pour afficher un document que le serveur possède déjà.
