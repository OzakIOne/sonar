# Lidarr → sonar

## Ce que fait le pont

Lidarr télécharge un album, puis exécute un **Custom Script** (Settings → Connect). Le script appelle `POST /api/v1/library/scan?wait=true` avec un jeton bearer. Sonar scanne alors l'inbox et importe l'album, sans session ni cookie.

La route répond `202` avec le job créé quand le scan démarre, `409 scan_already_running` si un scan tourne déjà, et `401 unauthenticated` sans jeton valide. Avec `?wait=true`, elle attend la fin du scan et renvoie le job terminé.

## Configuration

| Variable | Où | Rôle |
| --- | --- | --- |
| `SONAR_API_TOKEN` | serveur sonar | Jeton bearer, **vide = désactivé**, 24 caractères minimum. |
| `SONAR_API_TOKEN_SCOPE` | serveur sonar | Plafond de la clé : `read`, `write` ou `full` (défaut). Le scan demande `full`. |
| `SONAR_URL` | script Lidarr | URL du serveur, défaut `http://127.0.0.1:8080`. |
| `SONAR_API_TOKEN` | script Lidarr | Le même jeton que côté serveur. |

Le script ne s'en sert que pour `POST /api/v1/library/scan`, mais ce jeton équivaut au compte propriétaire sur [toute l'API](api.md#autres-accès), gestion des comptes comprise. Gardez-le comme un mot de passe. Le script accepte aussi un [jeton personnel](api.md) `full` dans la même variable : il expire et se révoque depuis les réglages, sans redémarrage.

## Script

Lidarr envoie `lidarr_eventtype=AlbumDownload` à un Custom Script. `scripts/lidarr-scan.sh` est prévu pour ça :

```bash
SONAR_URL=http://sonar:8080 \
SONAR_API_TOKEN=… \
  ./scripts/lidarr-scan.sh
```

Ajoute `--full` pour forcer un scan complet.

Dans **Lidarr → Settings → Connect → Custom Script** :

- Path : le chemin absolu de `scripts/lidarr-scan.sh` (rendu exécutable avec `chmod +x`) ;
- Arguments : vide, ou `--full` ;
- Events : `On Album Import` (`AlbumDownload`).

Le script lit `SONAR_URL` et `SONAR_API_TOKEN` dans son environnement : déclare-les au niveau du service Lidarr (systemd, Docker Compose), pas dans les arguments du script.

Le script imprime le JSON retourné par sonar et sort en erreur si le serveur répond HTTP 400 ou plus. Un `409` signifie qu'un scan tourne déjà : c'est transitoire, inutile de relancer en boucle.

## Exemple curl

```bash
curl --request POST \
  --header "Authorization: Bearer ${SONAR_API_TOKEN}" \
  --header 'Content-Type: application/json' \
  --data '{}' \
  "${SONAR_URL}/api/v1/library/scan?wait=true"
```

Le corps est optionnel : `{ "full": true }` pour forcer un scan complet.

## Sécurité

- Le jeton vaut **owner** sur toute l'API : traite-le comme un secret, jamais dans un dépôt, un ticket ou une URL.
- `SONAR_API_TOKEN` vide désactive complètement le bearer ; un jeton non vide doit faire au moins 24 caractères, sinon le serveur refuse de démarrer.
- `SONAR_API_TOKEN_SCOPE` borne la clé. Le propriétaire peut aussi la réduire ou la couper dans Réglages → Compte → Clé du serveur. Une clé coupée refuse le scan à la requête suivante.
- Derrière un proxy absent de `SONAR_TRUSTED_PROXIES`, tous les clients partagent la même adresse : le blocage après vingt jetons faux et les réseaux autorisés s'appliquent à tous ensemble.
- La comparaison est à temps constant. Le jeton reste néanmoins dans l'environnement du script et de Lidarr : protège ces environnements.
- Compromission = rotation : remplace la variable côté serveur et côté script, puis redémarre les deux.
- Garde sonar sur une interface privée ou derrière un reverse proxy : le jeton ne remplace pas TLS.

## Pourquoi pas un plugin ?

L'API plugin v1 ne permet pas de déclarer une route HTTP : un plugin expose des hooks (`play.recorded`, `playlist.resolved`) et des actions nommées appelées par `POST /api/v1/plugins/{id}/actions/{nom}`. Un script peut appeler ces actions avec un jeton `full`, mais lancer un scan ne demande aucune extension : la route existe déjà.
