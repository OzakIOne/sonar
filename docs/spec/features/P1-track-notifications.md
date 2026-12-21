# P1 — Notifications de changement de piste

Statut : livré par [S7-006](../../tickets/S7-006-track-notifications.md).

Ticket du lot P1 de l'[issue #1](https://github.com/OzakIOne/sonar/issues/1). Les réglages de lecture vivent dans le navigateur. Les notifications système préviennent d'un changement de piste sans revenir sur l'onglet Sonar, et restent désactivées tant que l'utilisateur ne les active pas explicitement.

## Parcours

- Dans **Réglages → Lecture**, la section **Notifications de changement de piste** indique l'état courant : désactivées par défaut, actives, refusées dans le navigateur ou non prises en charge.
- Activer les notifications demande la permission système au navigateur uniquement lors de ce clic, jamais au chargement de la page. Si l'utilisateur refuse ou ferme la demande, le réglage reste désactivé et l'état affiché reflète le choix du navigateur.
- Désactiver les notifications coupe immédiatement l'envoi sans modifier la permission du navigateur. Le choix survit au rechargement.
- Quand les notifications sont actives et autorisées, chaque changement de piste en cours de lecture affiche une notification silencieuse portant le titre, l'artiste (et l'album si connu) et la pochette. Les changements successifs remplacent la notification précédente au lieu de les empiler. Cliquer sur la notification ramène le focus sur la fenêtre et la ferme.

## Règles et erreurs

- Aucune notification n'est envoyée au rechargement sur une file restaurée en pause, lors d'une pause/reprise de la même piste, d'un déplacement dans la piste ou d'une répétition de la même piste.
- Si la permission du navigateur est révoquée ultérieurement, aucune notification n'est envoyée et les réglages affichent l'état refusé.
- Si l'API `Notification` est absente ou si le stockage local est indisponible, l'application reste fonctionnelle sans erreur ; l'interrupteur est désactivé quand l'API est absente ou refusée.

## Hors périmètre

Synchronisation entre appareils, notifications hors navigateur via service worker push, boutons d'action dans la notification et modification du contrat HTTP.
