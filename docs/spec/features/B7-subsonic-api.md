# Spec — B7 : API Subsonic pour les clients natifs (S14)

## Objectif

Permettre aux clients Subsonic et OpenSubsonic (Symfonium, Feishin, Substreamer, DSub, play:Sub) de parcourir, chercher et lire la bibliothèque Sonar, avec les favoris, écoutes et playlists du compte. Décision : [ADR-0018](../../adr/0018-subsonic-api.md). Surface détaillée : [contrat Subsonic](../contract/subsonic.md).

## User stories

1. En tant qu'auditeur, je génère un mot de passe Subsonic dans Réglages, je le copie avec l'adresse du serveur et mon nom d'utilisateur dans Symfonium, et je retrouve ma bibliothèque.
2. En tant qu'auditeur, j'écoute un morceau dans un client natif : le flux supporte l'avance rapide (`Range`) et le transcodage quand je limite le débit.
3. En tant qu'auditeur, je mets une étoile à un morceau dans le client : il apparaît dans mes favoris Sonar ; mes écoutes complètes alimentent mon historique et Last.fm/ListenBrainz.
4. En tant qu'auditeur, je vois et modifie mes playlists manuelles depuis le client ; mes playlists à règle s'affichent résolues, en lecture seule.
5. En tant que propriétaire, je révoque le mot de passe Subsonic d'un appareil perdu en le régénérant ou en le supprimant.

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
- `scrobble` avec `submission=true` crée une écoute `source=api` à l'instant `time` (ou maintenant) et la met dans la file de scrobble si le compte a activé un service.

## Erreurs attendues

Codes Subsonic du [contrat](../contract/subsonic.md#codes-derreur). Côté `/api/v1/settings/subsonic` : `401` sans session, `403` sans CSRF.

## Hors périmètre

- Méthodes listées comme non prises en charge dans le contrat.
- Plusieurs mots de passe Subsonic par compte, nommés par appareil.
- Étoiles d'album et d'artiste, notes.
- Transcodage MP3.
- Smoke test avec un vrai client natif (manuel, hors CI).
