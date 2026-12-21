# Spec — P2 : Liens de partage public avec Open Graph (S10-004)

Statut : livré par [S10-004](../../tickets/S10-004-public-shares.md).

## Objectif

Permettre à un utilisateur authentifié de créer un lien de partage public révocable pour un titre, un album ou une playlist, donnant accès sans connexion à une page HTML publique contenant les métadonnées Open Graph et la liste des pistes partagées.

## Règles métier

- **Gestion authentifiée (CSRF requis sur mutations)** :
  - `POST /api/v1/shares` (`{ targetType: "track" | "album" | "playlist", targetId, expiresInDays? }`) crée un lien avec jeton aléatoire URL-safe (`base64url`, 18 octets) et renvoie `201 ShareLink`. Vérifie que la cible existe (et appartient à l'utilisateur pour une playlist), sinon `404`.
  - `GET /api/v1/shares` liste les liens créés par l'utilisateur connecté.
  - `DELETE /api/v1/shares/{shareId}` révoque un lien appartenant à l'utilisateur (`204`, sinon `404`).
- **Consultation publique (sans session)** :
  - `GET /api/v1/public/shares/{token}` renvoie les métadonnées JSON publiques (`PublicShare`) sans exposer de chemin disque, d'identifiant utilisateur ou de jeton privé. Renvoie `404` si inconnu, expiré ou si la cible a été supprimée.
  - `GET /share/{token}` renvoie une page HTML autonome (`text/html; charset=utf-8`) avec balises Open Graph (`og:title`, `og:description`, `og:type` = `music.song` / `music.album` / `music.playlist`, `og:url`, `twitter:card`), échappement HTML strict anti-XSS, et liste lisible des pistes et durées. Renvoie `404` HTML si le lien est invalide ou expiré. `og:url` part de `SONAR_PUBLIC_URL` quand elle est définie, sinon de l'hôte de la requête ; `X-Forwarded-Host` et `X-Forwarded-Proto` ne comptent que depuis un proxy de confiance ([ADR-0009](../../adr/0009-auth.md#url-publique-absolue-6-décembre-2026)).
- **Stockage** : table `share_links` créée via la migration idempotente `5_share_links`.
- **Interface client** : action **Partager** dans le menu d'une piste, sur une fiche album et sur une fiche playlist ; crée le lien, copie l'URL `/share/{token}` dans le presse-papiers si disponible et confirme par toast.

## Hors périmètre

- Lecture audio publique sans compte depuis la page partagée.
- Statistiques de clics sur les liens partagés.

## Erreurs attendues

- `401` / `403` sur les routes `/api/v1/shares*` sans session ou sans CSRF.
- `404` sur cible inexistante ou jeton public inconnu/expiré/révoqué.
- `422` si `targetType` ou `expiresInDays` (hors `1..365`) est invalide.
