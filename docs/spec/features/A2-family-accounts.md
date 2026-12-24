# Spec — A2 : comptes famille (S13-001)

Statut : livré sur `main` par [S13-001](../../tickets/S13-001-family-accounts.md) et [S10-006](../../tickets/S10-006-admin-read-boundary.md) ; revue humaine validée le 6 décembre 2026.

## Objectif

Permettre au propriétaire d'un serveur Sonar de créer des comptes `member` pour sa famille, de les renommer, de réinitialiser leur mot de passe et de les supprimer, sans inscription publique. Chaque membre explore la bibliothèque partagée et garde ses favoris, écoutes, playlists et vues privés. Décisions durables : [ADR-0017](../../adr/0017-family-accounts.md). Ticket : [S13-001](../../tickets/S13-001-family-accounts.md). La frontière d'administration est fermée par [S10-006](../../tickets/S10-006-admin-read-boundary.md) dans la même tranche.

## User stories

- En tant que propriétaire, je crée le compte de Léa avec un identifiant et un mot de passe provisoire, puis je lui transmets ces informations hors de Sonar.
- En tant que propriétaire, je renomme un compte ou je réinitialise un mot de passe oublié ; les appareils déjà connectés du membre sont déconnectés.
- En tant que propriétaire, je supprime le compte d'un membre qui n'utilise plus le serveur, après confirmation, sans toucher à mes playlists ni à la bibliothèque.
- En tant que membre, je me connecte, j'écoute la bibliothèque et je gère mes favoris et mes playlists. Je ne vois ni les playlists, ni les vues, ni les favoris, ni les écoutes du propriétaire, ni les écrans d'administration.
- En tant que membre, je change mon propre mot de passe avec mon mot de passe actuel (`PATCH /auth/me`, route existante). Ma session courante reste ouverte ; mes autres sessions, mes autres lecteurs de transfert d'écoute et mon mot de passe Subsonic (donc ma clé `apiKey`) et mes [jetons d'API](S32-jetons-api.md) sont révoqués dans la même transaction.

## Règles métier

### Surface HTTP (contrat 1.2.0)

| Opération | Accès | Réponse |
| --- | --- | --- |
| `GET /api/v1/users` | propriétaire | `200 UserList` (propriétaire et membres, du plus ancien au plus récent) |
| `POST /api/v1/users` | propriétaire, CSRF | `201 User` |
| `PATCH /api/v1/users/{userId}` | propriétaire, CSRF | `200 User` |
| `DELETE /api/v1/users/{userId}` | propriétaire, CSRF | `204` |

- Un membre reçoit `403 forbidden` sur ces quatre opérations, une requête sans session `401 unauthenticated`, une mutation sans en-tête CSRF `403 csrf_missing`.
- Un jeton `full` du propriétaire et le jeton du serveur ouvrent aussi ces opérations, sans CSRF ([S32](S32-jetons-api.md)). Un jeton `read` ou `write` reçoit `403 insufficient_scope`.

### Création

- Corps `{username, password, displayName?}`, sans autre champ.
- Identifiant 1 à 64 caractères sans espace au début ni à la fin, mot de passe 1 à 256, nom affiché 1 à 128 ; le nom affiché vaut l'identifiant s'il est absent. Mêmes règles que le setup.
- Un identifiant déjà utilisé, quelle que soit la casse, répond `409 username_taken` sans rien créer. L'unicité est vérifiée par la contrainte `UNIQUE COLLATE NOCASE` dans la même instruction que l'insertion : deux créations simultanées ne peuvent pas aboutir toutes les deux.
- Le membre créé n'a ni session ni réglage : il se connecte par `POST /auth/login`.

### Modification

- Corps `{displayName?, password?}`, au moins un champ.
- `password` remplace le mot de passe sans demander l'ancien, puis supprime dans la même transaction toutes les sessions du membre, ses lecteurs de transfert d'écoute, son mot de passe Subsonic et ses jetons d'API, et ferme ses flux d'événements. Renommer seul ne déconnecte personne.
- Viser le propriétaire répond `409 owner_protected` ; un compte inconnu `404 user_not_found`.

### Suppression

- Supprime le membre et toutes ses données privées dans une transaction : sessions, lecteurs et offres de transfert, favoris, écoutes et file d'envoi des scrobbles, réglages de scrobbling, mot de passe Subsonic, jetons d'API, playlists et leurs éléments, vues, liens de partage, salons qu'il héberge, fusions de goûts qu'il a envoyées et consentements qu'il a donnés, demandes d'acquisition et imports créés par lui.
- Une piste qu'il aurait ajoutée à la playlist d'un autre compte y reste, sans auteur.
- Le salon d'un autre compte où il était invité reste à son hôte, file comprise, sans invité ; l'invitation n'est plus acceptable par personne. Une fusion de goûts d'un autre compte avec lui cesse d'être active.
- La bibliothèque, les tags, les jobs, le cache, le stockage des extensions et les données du propriétaire ne changent pas.
- Une session ouverte du membre répond `401` à la requête suivante.
- Viser le propriétaire répond `409 owner_protected` ; un compte inconnu `404 user_not_found`.

### Isolation des comptes

- Un membre lit la bibliothèque, écoute les pistes locales, voit les tags et gère ses favoris, ses playlists, ses vues et ses écoutes. Son mix hebdomadaire et son récapitulatif sont calculés à partir de ses seules écoutes et de ses seuls favoris.
- `GET /library/stats` compte uniquement les playlists du compte courant.
- Export global, jobs, imports et demandes d'acquisition (listes et détails) : propriétaire uniquement (`403` membre, `401` anonyme), avec les mutations déjà réservées.

### Interface web

- Réglages → section **Famille**, visible seulement pour le propriétaire et trouvable par la recherche des réglages : liste des comptes (nom affiché, identifiant, rôle, dernière activité), formulaire de création, renommage en ligne, réinitialisation du mot de passe et suppression avec confirmation.
- Les formulaires valident côté client les mêmes bornes que le serveur ; `username_taken` s'affiche sous le champ identifiant.
- Un membre ne voit ni la section Famille, ni l'export de la bibliothèque, ni le lien vers les imports.

## Hors périmètre

- Inscription publique, invitations par lien, promotion d'un membre en propriétaire, plusieurs propriétaires.
- Quotas, contrôle parental, profils sans mot de passe.

## Erreurs attendues

| Situation | Statut | `code` |
| --- | --- | --- |
| Corps invalide (longueurs, champ inconnu, aucun champ en modification) | 422 | `invalid_body` |
| JSON illisible | 400 | `invalid_body` |
| Identifiant déjà utilisé | 409 | `username_taken` |
| Compte visé = propriétaire | 409 | `owner_protected` |
| Compte inconnu | 404 | `user_not_found` |
| Membre sur une opération réservée | 403 | `forbidden` |
| Sans session | 401 | `unauthenticated` |
