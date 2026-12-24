# ADR-0036 — Jetons d'API personnels

Statut : accepté le 24 décembre 2026 ; revue humaine des permissions due. Porte à double sens : la migration `23_api_tokens` est réversible. Le retour en arrière efface les jetons, rien d'autre.

## Contexte

L'API est typée et documentée par le contrat, mais seule une session cookie avec CSRF l'ouvrait. Un script devait donc garder le mot de passe du compte. `SONAR_API_TOKEN` agit comme le propriétaire sur quelques opérations du serveur (scan, dossiers, fédération), et le mot de passe Subsonic n'ouvre que `/rest`.

## Décision

1. Un compte crée des **jetons personnels**, nommés, avec une portée et une durée. `read` lit ; `write` lit et modifie.
2. Un jeton agit **comme son compte, jamais plus** : le rôle est relu à chaque requête. Un membre avec `write` ne peut pas ce que sa session ne peut pas.
3. Une route est **fermée aux jetons par défaut**. Le contrat déclare celles qui les acceptent (`personalToken`) : bibliothèque, tags, playlists, vues, recherche, annotations, écoutes, flux audio. Comptes, réglages, identifiants, jetons, acquisitions, tâches, export, plugins, salons et transfert d'écoute exigent la session.
4. La valeur commence par `sonar_pat_`, porte 256 bits d'aléa et n'est affichée qu'à la création. La base ne garde que son empreinte.
5. Un jeton voyage dans `Authorization: Bearer`, jamais dans l'URL. Il dispense du CSRF, car un navigateur ne l'envoie pas de lui-même. S'il est présent, le cookie est ignoré.
6. Changer ou réinitialiser le mot de passe révoque les jetons du compte, comme le mot de passe Subsonic.
7. Le serveur sert une page lisible du contrat sur `/api/docs`, sans script ni dépendance.

## Conséquences

- Un test compare le contrat au serveur, opération par opération : une route ouverte aux jetons sans le déclarer, ou l'inverse, le fait échouer.
- Une balise `<audio>` ne peut pas envoyer de jeton : une application web tierce télécharge le flux avec `fetch`.
- `/api/docs` et `/openapi.json` sont publics. Ils décrivent le logiciel, pas la bibliothèque.

## Alternatives écartées

- **OAuth** : écrans de consentement et enregistrement d'applications, disproportionnés pour un serveur familial.
- **Étendre `SONAR_API_TOKEN`** : un secret unique, sans compte, qui agirait comme le propriétaire.
- **Une portée par ressource** : plus de choix à comprendre, sans besoin constaté. Ajouter une portée reste compatible.
- **Swagger UI ou Scalar** : une dépendance ou un script tiers pour afficher un document que le serveur possède déjà.
