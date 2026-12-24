# S33. Sécurité des jetons d'API

Statut : spécifié le 24 décembre 2026. Décision : [ADR-0037](../../adr/0037-durcir-les-jetons.md). Ticket : [S33-001](../../tickets/S33-001-securite-des-jetons.md). Base : [S32](S32-jetons-api.md).

## Création

- **Avec une session**, `full` demande `currentPassword`. Absent : `422 invalid_body`. Faux : `401 invalid_credentials`. Les essais comptent dans la limite des mots de passe, par adresse (IPv6 : `/64`) : `429`. `read` et `write` ne le demandent pas.
- **Avec un jeton**, le nouveau est son enfant. Son échéance est ramenée à celle du parent si elle la dépasse, ou si elle est sans fin et que le parent en a une.
- **Réseaux** : `allowedNetworks`, 20 au plus, adresses ou CIDR, IPv4 ou IPv6, normalisés et sans doublon. Vide : toute adresse. Un enfant sans réseaux hérite de ceux du parent ; sinon chacun des siens doit tenir dans un de ceux du parent, ou `422 invalid_body`.
- **Avec `SONAR_API_TOKEN`**, pas de parent ; le jeton est lié à la clé.

## Révocation

- Révoquer un jeton révoque ses descendants, à tous les niveaux, avec leurs lecteurs et leurs flux.
- Changer ou réinitialiser un mot de passe révoque les jetons du compte (S32) : le journal ne garde que la ligne du mot de passe.
- Au démarrage et à chaque changement de la clé du serveur, les jetons liés à une clé différente, coupée ou de portée devenue inférieure sont révoqués de la même façon.

## Usage

- Hors de ses réseaux : `403 address_not_allowed`, sans toucher à la dernière utilisation. Un refus pour la portée, lui, compte comme une utilisation.
- Une adresse absente (inconnue) est hors de tout réseau.
- Une adresse nouvelle pour un jeton déjà utilisé écrit `token_new_address`. La première adresse ne prévient pas. Les adresses IPv6 se comparent par `/64`. Un jeton retient ses 50 dernières adresses.
- Un refus d'adresse écrit `token_refused_address`.
- Au plus 20 événements d'adresse par jeton et par 24 heures, et un seul par adresse et par genre sur cette durée.

## Jetons faux

- 20 jetons différents et faux depuis une adresse (IPv6 : `/64`) en 15 minutes : `429 rate_limited` avec `Retry-After` pour toute requête avec `Authorization: Bearer` depuis cette adresse, même valide. Une requête sans cet en-tête, donc une session, n'est jamais bloquée.
- Répéter le même jeton faux compte une fois. Un jeton de fédération faux compte aussi.
- La mémoire est bornée ; un redémarrage l'efface.

## Clé du serveur

- `SONAR_API_TOKEN_SCOPE` : `read`, `write` ou `full` (défaut). Autre valeur : le serveur refuse de démarrer.
- `GET` et `PUT /api/v1/settings/server-key`, propriétaire. L'accès effectif est le plus petit du plafond et du réglage. Le réglage choisi est gardé même s'il ne change pas l'accès : relever le plafond n'élargit pas la clé.
- `off` : `401 invalid_api_token` partout, avant la création du compte comprise. Portée trop faible : `403 insufficient_scope`.

## Journal

| Genre | Compte | Sujet |
| --- | --- | --- |
| `token_created`, `token_revoked` | celui du jeton | nom du jeton |
| `token_new_address`, `token_refused_address` | celui du jeton | nom du jeton |
| `server_key_changed` | propriétaire | nouvel accès |
| `password_changed` | le sien | aucun |
| `subsonic_password_set`, `subsonic_password_removed` | le sien | aucun |
| `account_created`, `account_deleted` | propriétaire | nom du compte |
| `account_password_reset` | propriétaire et membre | nom du compte |
| `federation_grant_created`, `federation_grant_revoked` | propriétaire | nom de l'accès |

- `GET /api/v1/settings/security-events`, paginé, le plus récent d'abord. Aucune route ne l'efface.
- Un descendant révoqué avec son parent a sa propre ligne.
- Jamais de valeur de jeton ni de mot de passe.
- Créer le premier compte (installation) n'écrit rien.
- Une action refusée n'écrit rien, sauf `token_refused_address`.

## Alertes

- `GET /api/v1/settings/security-alerts` : événements non vus de genre `token_created`, `token_new_address`, `token_refused_address`, et jetons vivants qui expirent sous 7 jours.
- `POST /api/v1/settings/security-alerts/seen` : session seulement.

## Interface

**Réglages → Compte** :

- Un bandeau d'alertes en haut de la page des réglages, avec « Compris » qui marque les événements vus. Un jeton qui expire reste signalé tant qu'il n'est pas révoqué ou expiré.
- Le formulaire de jeton demande le mot de passe pour « Accès complet » et propose un champ « Réseaux autorisés », facultatif.
- La liste montre la dernière adresse, les réseaux et l'origine (jeton parent ou clé du serveur). Révoquer un parent prévient que ses enfants partent avec lui.
- « Journal de sécurité », paginé.
- Pour le propriétaire, « Clé du serveur » : accès, dans la limite du plafond ; absent si la clé n'est pas réglée.

## Hors périmètre

OAuth, JWT, signature, courriel ou notification poussée, journal des lectures, réseaux pour `SONAR_API_TOKEN`.
