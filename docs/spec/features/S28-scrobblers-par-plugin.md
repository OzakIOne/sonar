# S28. Autres services de scrobble

Statut : spécifié le 24 décembre 2026. Décision : [ADR-0035](../../adr/0035-services-de-scrobble-par-plugin.md). Ticket : [S28-001](../../tickets/S28-001-scrobblers-par-plugin.md).

## Parcours

Dans **Réglages → Scrobbling → Autres services**, je connecte Maloja avec son adresse et sa clé. Mes écoutes suivantes y partent, en plus de Last.fm et ListenBrainz si je les utilise.

## Services fournis

| Service | Identifiants | Adresse |
| --- | --- | --- |
| Libre.fm | nom d'utilisateur, mot de passe | fixe |
| Rocksky | clé API | fixe |
| Maloja | clé API | celle du propriétaire |
| Koito | clé API | celle du propriétaire |
| Serveur compatible ListenBrainz | jeton | celle du propriétaire |

## Connexion

- Chaque compte a ses connexions. `GET /api/v1/settings/scrobblers` les liste sans jamais rendre d'identifiant.
- `PUT` vérifie d'abord auprès du service, 15 secondes au plus, puis chiffre et enregistre. Se reconnecter remplace les identifiants. Un refus ou un échec n'enregistre rien et laisse l'ancienne connexion.
- Erreurs : `404 not_found` service inconnu ; `422 invalid_body` champ manquant, inconnu, ou adresse donnée à un service qui en a une fixe ; `422 invalid_address` ; `422 scrobbler_address_required` ; `422 scrobbler_refused` ; `422 scrobbler_unreachable` ; `403 address_owner_only`.
- L'adresse suit les règles de [S27](S27-federation.md). Un membre qui n'en envoie pas prend celle du propriétaire, copiée dans sa connexion. Si le propriétaire change d'adresse ou se déconnecte, les membres déjà connectés gardent la leur ; se reconnecter prend l'adresse actuelle du propriétaire, ou garde la leur s'il n'en a plus.
- `DELETE` efface les identifiants et les écoutes en attente pour ce service, après confirmation dans l'interface. L'historique reste.

## Envoi

- L'interrupteur « Envoyer mes écoutes » commande tous les services. Connecter un service ne l'allume pas.
- Une écoute est mise en file pour chaque service connecté dont le plugin est installé. Les écoutes antérieures à la connexion ne sont pas envoyées.
- Les services sont livrés en parallèle, 10 secondes au plus par écoute, 50 écoutes au plus par service et par passage.
- Une écoute est réservée avant l'envoi, pour que deux passages simultanés ne l'envoient pas deux fois. Se reconnecter relance les écoutes en échec, pas celle en cours d'envoi.
- Maloja répond `409` à une écoute qu'il a déjà : elle est tenue pour livrée.

## Limites

- Les tentatives reprennent à une écoute suivante, au moins 5 minutes après l'essai précédent, pas sur une horloge. Leur nombre n'est pas limité : une longue panne ne perd rien. C'est aussi le cas de Last.fm et ListenBrainz.
- Une réponse perdue après réception peut créer un doublon chez un service qui ne les détecte pas.

## Hors périmètre

« En cours d'écoute », import de l'historique d'un service, favoris, recommandations.
