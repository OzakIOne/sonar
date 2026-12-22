# Transfert d'écoute : scénarios de conformité

Ces scénarios de [S8-001](../../tickets/S8-001-handoff-contract.md) définissent ce que la tranche serveur doit vérifier. Les tests de schéma vérifient les corps OpenAPI aujourd'hui. Les tests HTTP ci-dessous restent à brancher dans la suite partagée quand un backend implémente les routes.

## Préparation

Sur une base de test, préparer deux comptes et des pistes connues. Le premier compte ouvre deux sessions de navigateur distinctes, source et destination. Il ouvre aussi un deuxième lecteur avec le même cookie que la source pour vérifier l'isolation entre onglets. Un autre client du premier compte joue le rôle de destination concurrente. Le second compte sert à vérifier l'isolation. La préparation des comptes ne nécessite pas de nouvelle route publique.

## Cas HTTP

| Cas | Scénario | Résultat observable |
| --- | --- | --- |
| Inscription | Inscrire deux lecteurs avec le même cookie ; inscrire un troisième avec une session distincte du même compte. | `201`, preuves distinctes et réponse `private, no-store`. La liste et la lecture d'offres n'incluent aucune preuve. |
| Frontière de session | Appeler sans cookie, sans preuve, avec une preuve liée à une autre session ou sans CSRF sur une mutation. | `401` si la session manque, `403` pour une preuve ou un CSRF invalide. Aucun état de transfert modifié. |
| Publication | Créer une offre, répéter sa création, puis lister depuis la destination. | `201`, puis `200` avec le même identifiant et la même échéance. Seules les offres disponibles d'autres lecteurs du compte sont listées. Aucun instantané. |
| Course | Deux destinations demandent la même offre avec la version annoncée. | Une seule réponse `200 pending`, l'autre `409 handoff_conflict`. L'offre n'apparaît plus dans la liste. Une relance par le gagnant retrouve le même `requestId` et la même échéance. |
| Permissions | Un autre compte lit, réclame ou confirme l'offre. Un lecteur du compte non participant tente de confirmer avec son propre secret. | Autre compte : `404 handoff_not_found`, liste vide pour cette offre. Lecteur du même compte autre que la source : `403 playback_player_forbidden`. La source et la destination retrouvent toujours l'état de la demande. |
| Requête mal formée | Envoyer du JSON illisible ou un identifiant d'offre invalide. | `400`, sans modification de l'état. |
| Version et instantané | Confirmer avec une ancienne version, un autre `requestId`, un index en dehors de la file, une position hors de la piste ou une piste absente. | `409` pour la version ou la demande, `422 invalid_playback_snapshot` pour l'instantané. La demande reste en attente, sans instantané exposé. |
| Attribution | Confirmer avec une file contenant deux fois la même piste et `currentIndex` pointant sur la seconde occurrence. | `200 granted`, bonne destination, ordre et index intacts. La version s'incrémente une seule fois. La lecture de l'offre retrouve le résultat. |
| Réponse perdue | Rejouer la demande d'origine et la confirmation identique après attribution ; rejouer la confirmation avec une position différente. | Relectures identiques, sans changer l'échéance ou la version ; position différente en `409 handoff_conflict`. |
| Expiration | Consulter la demande à son échéance et envoyer la confirmation à cette même échéance. | `200 expired` sans instantané, puis `409 handoff_expired`. Aucune attribution. Piloter le temps dans les tests de transition ; ne pas dépendre d'une attente au milliseconde près en CI. |
| Déconnexion | Révoquer la session source avant une demande. Sur une deuxième offre, révoquer la session de la destination après sa demande, avant la confirmation. | La preuve révoquée ne fonctionne plus. Le premier transfert disparaît de la liste et une demande avec son identifiant répond `409 handoff_source_unavailable`. La confirmation du deuxième répond `409 handoff_destination_unavailable`. La deuxième demande expire sans changement de destinataire. |
| Appareils connectés | Ouvrir le flux de deux lecteurs du compte et d'un lecteur d'un autre compte, annoncer une piste, puis fermer un flux. | Chaque lecteur ne voit que les autres lecteurs connectés de son compte. Le lecteur fermé disparaît. |
| Transfert direct | Le demander depuis la destination, depuis la source, depuis un tiers, puis vers un lecteur déconnecté. | `pending`, puis offre réservée invisible du tiers ; `403 playback_player_forbidden` ; `409 handoff_source_unavailable` ou `409 handoff_destination_unavailable`. |
| Contrat servi | Comparer `GET /openapi.json` au document gelé et valider les corps des réponses ci-dessus. | Égalité du document, succès et erreurs conformes aux schémas. |

Le serveur juge l'ordre des transitions, pas l'état physique de l'audio. Le scénario Chromium de la [spec P4](../features/P4-device-handoff.md) doit prouver l'arrêt réel de la source avant la reprise de la destination.
