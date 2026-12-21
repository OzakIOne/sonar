# S2-028 — Jouer un téléchargement après rechargement

Statut : fait. Prouvé par l'e2e `pwa-offline.spec.ts`.

- Objectif : jouer un morceau enregistré depuis Hors-ligne après coupure réseau et rechargement en production.
- Dépendances : téléchargement local (S2-023), shell PWA (S2-025), [spec de lecture hors-ligne](../spec/features/S2-offline-playback.md).
- Hors périmètre : cache des API, restauration de session, lecture automatique, nouveau contrat HTTP.
- Acceptation : après `Garder hors-ligne`, sans avoir lancé la lecture, couper le réseau, ouvrir/recharger Hors-ligne, jouer le morceau et observer le temps écoulé avancer. Les données locales existantes restent utilisables. Un fichier manquant déclenche un message explicite sans lancer de flux. Une déconnexion verrouille les téléchargements ; seule une reconnexion au même compte les réactive.
- Vérification : `pnpm e2e:pwa` (Chromium, backend Effect réel, build de production).
