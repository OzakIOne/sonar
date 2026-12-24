# ADR-0035 — Services de scrobble ajoutés par des plugins

Statut : accepté le 24 décembre 2026. Porte à double sens : la migration `21_scrobble_connections` est réversible. Le retour en arrière efface les connexions à ces services et leurs écoutes en attente, jamais l'historique.

## Contexte

Le serveur n'envoyait les écoutes qu'à Last.fm et ListenBrainz. Les alternatives sont nombreuses et changent souvent : Libre.fm, Rocksky, Maloja, Koito, et tout serveur qui imite l'API ListenBrainz. Chacune a ses écarts (chemin, unité de durée, erreurs rendues en HTTP 200).

## Décision

1. Un plugin **déclare** ses services dans `plugin.json` (`scrobblers`) et fournit deux fonctions, `connect` et `submit`. Il ne fait que parler au service.
2. Le serveur garde tout le reste : file d'attente, délais, chiffrement des identifiants, droits et interface. Un service est nommé `<plugin>/<service>` dans la file.
3. Le plugin `plugins/scrobblers/` est fourni et couvre les cinq cas cités.
4. Last.fm et ListenBrainz restent dans le serveur : leurs connexions existent déjà et ListenBrainz sert aussi aux recommandations.
5. Un mot de passe est échangé contre une session, jamais conservé.
6. Seul le propriétaire choisit l'adresse d'un service auto-hébergé, avec les règles d'adresse de S27. Un membre réutilise celle du propriétaire : sinon tout compte pourrait faire appeler une machine du réseau par le serveur.

## Conséquences

- Ajouter un service ne demande ni migration, ni route, ni écran.
- Un plugin est du code de confiance : il voit les identifiants du service qu'il gère.
- Les services sont livrés en parallèle : un service muet ne retient pas les autres.
- L'adresse est copiée chez chaque membre, car son compte vit sur ce serveur-là : quand le propriétaire la change ou se déconnecte, les membres restent sur l'ancienne jusqu'à leur prochaine connexion.
- Retirer un plugin laisse la connexion visible, pour pouvoir l'effacer.

## Alternatives écartées

- **Tout écrire dans le serveur** : chaque nouveau service demanderait une version de Sonar.
- **Utiliser le hook `play.recorded`** : ni file d'attente, ni reprise, ni identifiants par compte, ni chiffrement.
- **Changer `SONAR_LISTENBRAINZ_URL`** : un seul service à la fois, pour tous les comptes, et les recommandations cesseraient de marcher.
