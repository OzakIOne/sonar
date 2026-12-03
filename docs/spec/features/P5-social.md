# P5. Écouter ensemble et croiser ses goûts

Statut : cadrage. Voir l'[epic #1](https://github.com/OzakIOne/sonar/issues/1). Les parcours suivants sont des propositions tant que leurs décisions produit ne sont pas validées. Aucun contrat public ni migration n'est gelé.

## Session partagée

Un compte ouvre une session privée et invite un autre compte du même serveur. Une fois l'invitation acceptée, les deux membres voient la même file. Tous deux peuvent ajouter, déplacer et retirer les pistes à venir. L'invitation ne donne pas accès aux favoris, à l'historique, aux playlists privées ni aux commandes de la lecture P4 du compte hôte.

### Où joue le son ?

- **Sur l'appareil de l'hôte (recommandé).** Les invités coéditent la file dans leur navigateur. Ils n'entendent pas le son de la session sur leur appareil. L'hôte garde les commandes audio. Une session partagée n'est pas un transfert P4 entre comptes.
- **Sur chaque appareil.** Chaque participant lit l'audio depuis le serveur. Il faut définir une horloge commune, le rattrapage après retard réseau, les limites de dérive et le comportement si l'hôte disparaît. La convergence de la file seule ne prouve pas cette synchronisation.

### Règles communes proposées

- La file appartient à la session côté serveur. Les modifications portent sur des entrées identifiées et non sur leurs indices. Une piste peut apparaître plusieurs fois sans que ses occurrences soient confondues.
- Deux modifications concurrentes partent d'une version de file. Le serveur en accepte au plus une pour cette version. L'autre client recharge l'ordre confirmé avant de réessayer. Répéter une opération dont la réponse a été perdue ne crée aucun doublon.
- L'hôte peut fermer le salon ou retirer un invité. Un invité peut partir. Après révocation, la lecture de l'état, les modifications et les prochains événements sont refusés. Une reconnexion relit l'état complet avant d'appliquer les mises à jour suivantes.
- Une file partagée ne modifie pas une playlist ni la file personnelle sauvegardée. Pas de salon public, de découverte d'inconnus ni de droit d'édition transmis par simple possession d'un identifiant de session.

## Fusion de goûts

Deux comptes autorisent explicitement le calcul d'une sélection commune. Rejoindre une session partagée ne vaut pas consentement pour ce calcul. Le résultat est visible à la paire, pas à tout le serveur.

Proposition v1 : prendre les favoris comme signal volontaire, comparer leur intersection et leur union et construire une sélection équilibrée des pistes communes et des pistes propres à chacun. Afficher la base de calcul avec le score. Si un compte n'a pas assez de favoris, afficher « données insuffisantes », pas un score nul. Éviter les notifications ou classements automatiques.

Même sans transmettre les favoris bruts, la sélection peut révéler qu'une piste plaît à l'autre personne. Le consentement doit le dire avant d'afficher le résultat. La révocation retire l'accès aux futurs résultats ; elle ne peut pas faire oublier ce que l'autre personne a déjà vu ou exporté.

## Préconditions établies

- [P4](P4-device-handoff.md) donne un précédent pour le contrôle du lecteur et la reconnexion, mais son périmètre est un seul compte. P5 ne doit pas élargir les autorisations P4.
- L'API [des comptes](../../../apps/server-effect/src/http/auth-routes.ts) permet la connexion et la liste des comptes par le propriétaire ; elle n'expose pas de création publique de membre. La conformité peut ensemencer deux comptes sur une base de test. L'usage réel demande un chemin d'enrôlement ou deux comptes déjà provisionnés.

Le [ticket S10-001](../../tickets/S10-001-social-contract.md) définit le travail de contrat avant l'implémentation.

## Preuves attendues

- Deux comptes sur un backend réel modifient une même file, dont deux occurrences de la même piste. Les deux vues convergent. Couvrir un conflit, une réponse perdue, une reconnexion et une révocation pendant la consultation.
- Un compte tiers ne peut ni découvrir, ni lire, ni modifier la session. Une invitation expirée ou révoquée n'accorde aucun droit.
- Aucun résultat de goûts n'est visible sans deux consentements actifs. Tester le score déterministe, le cas sans signal, l'équilibre de la sélection et la révocation. Ne pas exposer les favoris bruts dans une réponse.
- Les scénarios partagés valident la surface HTTP sur un backend réel. Un résultat sur Effect ne vaut pas parité Go.
