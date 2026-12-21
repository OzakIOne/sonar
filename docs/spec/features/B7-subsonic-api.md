# Spec — B7 : API Subsonic pour les clients natifs (S14)

Statut : livré sur `main` par S14-001 à S14-010 ; ADR-0018 et migrations validés le 6 décembre 2026. Reste l'essai à la main d'applications natives (Symfonium, Feishin, DSub).

## Objectif

Permettre aux clients Subsonic et OpenSubsonic (Symfonium, Feishin, Substreamer, DSub, play:Sub) de parcourir, chercher et lire la bibliothèque Sonar, avec les favoris, écoutes et playlists du compte. Décision : [ADR-0018](../../adr/0018-subsonic-api.md). Surface détaillée : [contrat Subsonic](../contract/subsonic.md).

## User stories

1. En tant qu'auditeur, je génère un mot de passe Subsonic dans Réglages, je le copie avec l'adresse du serveur et mon nom d'utilisateur dans Symfonium, et je retrouve ma bibliothèque.
2. En tant qu'auditeur, j'écoute un morceau dans un client natif : le flux supporte l'avance rapide (`Range`) et le transcodage quand je limite le débit.
3. En tant qu'auditeur, je mets une étoile à un morceau dans le client : il apparaît dans mes favoris Sonar ; mes écoutes complètes alimentent mon historique et Last.fm/ListenBrainz.
4. En tant qu'auditeur, je vois et modifie mes playlists manuelles depuis le client ; mes playlists à règle s'affichent résolues, en lecture seule.
5. En tant que propriétaire, je révoque le mot de passe Subsonic d'un appareil perdu en le régénérant ou en le supprimant.
6. En tant qu'auditeur, je reprends sur mon téléphone la file laissée sur l'ordinateur (`savePlayQueue`/`getPlayQueue`), je pose un signet dans un long morceau et je note ou mets une étoile à un album ou un artiste depuis le client.
7. En tant qu'auditeur, j'ouvre la fiche d'un artiste dans le client : je vois ses artistes proches, ses morceaux les plus écoutés et des morceaux similaires.
8. En tant que propriétaire, je gère les comptes membres, les radios internet et le scan depuis un client Subsonic d'administration, sans droit de plus que dans Sonar.
9. En tant qu'auditeur, je partage un morceau depuis le client : le lien est un partage public Sonar que je retrouve et révoque dans l'application.

## Règles métier

### Mot de passe Subsonic

- Un compte a au plus un mot de passe Subsonic. `PUT /api/v1/settings/subsonic` en génère un nouveau, remplace l'ancien et le renvoie une seule fois. `GET` indique s'il existe et depuis quand, jamais sa valeur. `DELETE` le révoque ; un second `DELETE` répond aussi `204`.
- Les trois routes exigent une session ; `PUT` et `DELETE` exigent le jeton CSRF.
- Le mot de passe Subsonic sert pour `t`+`s`, `p` et `apiKey`. Le mot de passe de connexion n'est accepté qu'en `p`.
- Le panneau « Clients Subsonic » de Réglages montre l'adresse du serveur (origine de la page), le nom d'utilisateur, la date de génération, et les actions Générer, Régénérer et Révoquer. Le mot de passe généré s'affiche une fois avec un bouton Copier, puis disparaît au rechargement.

### Requêtes `/rest`

- Chaque requête authentifiée agit pour un seul compte, avec les mêmes règles de portée que `/api/v1`.
- Les échecs d'authentification sont limités comme la connexion (10 par 15 minutes et par adresse et identifiant).
- Les identifiants ne sont jamais journalisés ni placés dans une trace.

### Lecture

- Les objets Subsonic dérivent des mêmes lectures que `/api/v1` : un morceau a les mêmes favoris, compteurs d'écoute et tags.
- `scrobble` avec `submission=true` crée une écoute `source=api` à l'instant `time` (ou maintenant) et la met dans la file de scrobble si le compte a activé un service. Avec `submission=false`, la piste devient la lecture en cours du compte pour ce client, visible du seul compte par `getNowPlaying`.

### Compatibilité complète (S14-006 à S14-010)

- Chaque méthode Subsonic 1.16.1 et OpenSubsonic a un statut documenté dans l'[inventaire](../contract/subsonic.md#inventaire-des-méthodes) ; le serveur et l'inventaire sont comparés par un test.
- Étoiles d'album et d'artiste, notes 1..5 de piste, d'album et d'artiste, file sauvegardée et signets appartiennent au compte : aucun autre compte, propriétaire compris, ne les lit.
- `averageRating` n'est jamais servi.
- La gestion des comptes, des radios et le lancement du scan sont réservés au propriétaire (erreur 50 sinon) et passent par les services de `/api/v1`. Le compte propriétaire n'est jamais modifié par Subsonic.
- Les partages créés par Subsonic sont des liens de partage public ordinaires, visibles dans Sonar.
- Les URL de radio sont `http` ou `https` sans identifiants ; le serveur ne les contacte jamais.
- Supprimer un membre supprime ses étoiles, notes, file et signets.

## Erreurs attendues

Codes Subsonic du [contrat](../contract/subsonic.md#codes-derreur) : 50 pour une méthode réservée au propriétaire appelée par un membre ou pour le compte propriétaire visé par une gestion de compte, 70 pour un objet inconnu ou appartenant à un autre compte, 10 pour un `currentIndex` hors de la file, 0 pour une URL de radio ou une échéance de partage refusée. Côté `/api/v1/settings/subsonic` : `401` sans session, `403` sans CSRF.

## Hors périmètre

- Méthodes listées comme non prises en charge dans le contrat.
- Plusieurs mots de passe Subsonic par compte, nommés par appareil.
- Étoiles et notes d'album et d'artiste dans l'interface web et dans `/api/v1`.
- Transcodage MP3, HLS, `timeOffset`.
- Podcasts, vidéos, jukebox et chat (lectures vides, écritures refusées).
- Biographies et images d'artiste venues de Last.fm.
- Smoke test avec un vrai client natif (manuel, hors CI).
