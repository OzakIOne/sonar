# ADR-0015. Confirmer l'arrêt avant de transférer l'écoute

Statut : accepté — implémenté sur `main` (lot P4, contrat OpenAPI 1.1.0+, migration `6_playback_handoff`).

## Contexte

Chaque lecteur joue et stocke sa file localement. Un appareil peut perdre le réseau tout en continuant à jouer, notamment si les octets sont déjà chargés. Un délai réseau ou une absence de signal ne permet donc pas de conclure que son audio s'est arrêté.

## Décision

Le navigateur destinataire attend que le serveur lui attribue le contrôle. Le serveur ne l'attribue que sur confirmation du navigateur source pour la demande en cours. Avant de confirmer, le navigateur source bloque tout redémarrage de l'audio lié au transfert, capture la position réelle et arrête sa lecture.

Le serveur valide dans une même transaction le compte, les deux instances de lecteur, la demande, son échéance et la version de contrôle. Il attribue au plus une fois le contrôle et enregistre l'instantané final avec la nouvelle version. Une répétition de la même confirmation ne crée pas de deuxième attribution. Une demande expirée ne peut plus être confirmée.

Le serveur vérifie la session authentifiée et son lien à l'instance du lecteur. Un identifiant de navigateur ou un nom d'appareil ne suffit pas à autoriser une transition.

## Conséquences

Un appareil injoignable ne peut pas être remplacé pendant ce transfert. Le destinataire ne démarre pas depuis une position approximative. Une confirmation arrivée trop tard ne remet pas automatiquement l'audio en route. La règle ne couvre pas les lectures locales indépendantes.

La première tranche ne synchronise ni la télécommande, ni les réglages, ni le minuteur. Elle n'ajoute pas de flux SSE. Voir la [spec P4](../spec/features/P4-device-handoff.md) pour le parcours complet.
