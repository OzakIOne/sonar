# S2 — Jouer un téléchargement après rechargement

Statut : livré par [S2-028](../../tickets/S2-028-offline-playback.md).

Une personne qui a gardé un morceau sur son appareil peut ouvrir Hors-ligne, même après un rechargement sans réseau, et lancer la lecture depuis cet écran. La présence d'un titre dans le lecteur ne suffit pas : la position de lecture doit avancer sans accès au serveur.

- La liste et la lecture utilisent les données locales ; aucun accès à la bibliothèque ou à la file précédente n'est requis.
- Les téléchargements existants restent lisibles. Si les octets ont été évincés, informer la personne au lieu de lancer un flux réseau depuis cet écran.
- Lire un téléchargement remplace la file actuelle par ce seul morceau. Le format de persistance de la file ne change pas.
- Une déconnexion explicite arrête la lecture et verrouille les téléchargements de cet appareil sans les supprimer. Seule une reconnexion réussie au même compte les déverrouille. Les téléchargements locaux ne sont pas isolés par compte ; un appareil partagé nécessite un profil navigateur distinct par compte.
- Le contrat HTTP reste inchangé. Le service worker sert le shell, pas les téléchargements ni les requêtes de médias.
