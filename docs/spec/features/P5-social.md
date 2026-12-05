# P5. Écouter ensemble et croiser ses goûts

Statut : serveur Effect implémenté et intégré sur `main` (contrat 1.2.0, migration `8_social_rooms`, [S15-003](../../tickets/S15-003-shared-queue-server.md) et [S15-004](../../tickets/S15-004-taste-blend-server.md)). Le contrat et la migration ont été intégrés sans revue humaine, à la demande de l'utilisateur ; cette revue reste due ([#3](https://github.com/OzakIOne/sonar/issues/3)). L'interface web ([S15-005](../../tickets/S15-005-social-web.md)) est faite, avec la page de salon distincte. La parité Go reste à faire. Voir l'[epic #1](https://github.com/OzakIOne/sonar/issues/1) et l'[ADR-0016](../../adr/0016-host-only-social-room.md).

## Session partagée

Un compte ouvre une session privée et invite un autre compte du même serveur. Une fois l'invitation acceptée, les deux membres voient la même file. Tous deux peuvent ajouter, déplacer et retirer les pistes à venir. L'invitation ne donne pas accès aux favoris, à l'historique, aux playlists privées ni aux commandes de la lecture P4 du compte hôte.

### Lecture chez l'hôte

Seul le navigateur de l'hôte joue le son. L'invité coédite les pistes à venir, sans commande audio ni lecture locale lancée par le salon. Une déconnexion ne transfère jamais le rôle d'hôte. La première version ne synchronise ni la position audio, ni les horloges. Elle ne modifie pas les droits de P4.

### Règles de la première version

- Un salon accueille un hôte et un invité. L'hôte saisit le nom de compte du destinataire, reconnu sans tenir compte de la casse comme à la connexion : « Lea » atteint le compte « lea », et deux comptes ne peuvent pas différer seulement par la casse. Il lui transmet l'identifiant d'invitation hors de Sonar. L'identifiant seul ne donne aucun droit. La réponse de création ne révèle pas si le compte cible existe. La file appartient au salon côté serveur. Les modifications portent sur des entrées identifiées et non sur leurs indices. Une piste peut apparaître plusieurs fois sans que ses occurrences soient confondues.
- Deux modifications concurrentes partent d'une version de file. Le serveur en accepte au plus une pour cette version. L'autre client recharge l'ordre confirmé avant de réessayer. Répéter une opération dont la réponse a été perdue ne crée aucun doublon.
- L'hôte peut fermer le salon ou retirer l'invité. Un invité peut partir. Les membres retrouvent les salons auxquels ils ont accès depuis une nouvelle session, sans identifiant conservé dans le navigateur. La première version ne remplace pas un invité dans un salon existant. Après révocation, l'ancien invité ne voit plus la file et ne peut plus la modifier. Une reconnexion relit l'état complet. La première version interroge le serveur tant que le salon est ouvert, sans ajouter de flux SSE.
- Une file partagée ne modifie pas une playlist ni la file personnelle sauvegardée. L'hôte décide seul quand une piste quitte les pistes à venir pour être lue. Un conflit sur cette action se traite comme un autre conflit de version. Pas de salon public, de découverte d'inconnus ni de droit d'édition transmis par simple possession d'un identifiant de session.

## Fusion de goûts

Deux comptes autorisent explicitement le calcul d'une sélection commune. Rejoindre une session partagée ne vaut pas consentement pour ce calcul. Le résultat est visible à la paire, pas à tout le serveur.

La première proposition utilise uniquement les favoris dont la piste est encore disponible. Si un compte en a moins de cinq, le résultat est « données insuffisantes ». Sinon, le score est le pourcentage arrondi de pistes communes parmi les favoris distincts des deux comptes. Un score nul signifie que les deux ensembles sont suffisants mais ne se recouvrent pas. La sélection prend jusqu'à deux favoris communs et jusqu'à deux favoris exclusifs de chaque compte. Dans chaque groupe, elle choisit les premiers identifiants en ordre croissant, puis trie tous les titres ensemble par identifiant. La liste ne code pas l'origine d'un titre par sa position et n'énumère pas l'ensemble des favoris d'un compte admissible.

Même sans transmettre les favoris bruts, la sélection et les variations du score peuvent révéler des préférences. Le consentement doit le dire avant d'afficher le résultat. Ce calcul ne rend pas les goûts anonymes. Chaque partie peut retrouver et révoquer son consentement depuis une nouvelle session. La révocation retire l'accès aux futurs résultats ; elle ne peut pas faire oublier ce que l'autre personne a déjà vu ou exporté.

## Préconditions établies

- [P4](P4-device-handoff.md) donne un précédent pour le contrôle du lecteur et la reconnexion, mais son périmètre est un seul compte. P5 ne doit pas élargir les autorisations P4.
- L'API [des comptes](../../../apps/server-effect/src/http/auth-routes.ts) permet au propriétaire de créer les comptes membres (A2). La conformité crée ainsi l'invité et le tiers, voir [la vérification](../../verification.md).

Le [ticket S15-001](../../tickets/S15-001-social-contract.md) définit le travail de contrat avant l'implémentation.

## Preuves attendues

- Deux comptes sur un backend réel modifient une même file, dont deux occurrences de la même piste. Les deux vues convergent. Couvrir un conflit, une réponse perdue, une reconnexion et une révocation pendant la consultation.
- Un compte tiers ne peut ni découvrir, ni lire, ni modifier la session. Une invitation expirée ou révoquée n'accorde aucun droit.
- Aucun résultat de goûts n'est visible sans deux consentements actifs. Tester le score déterministe, le cas sans signal, l'équilibre de la sélection et la révocation. Ne pas exposer les favoris bruts dans une réponse.
- Les scénarios partagés valident la surface HTTP sur un backend réel. Un résultat sur Effect ne vaut pas parité Go.
