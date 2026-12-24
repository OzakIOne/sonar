# S27-001. Lire la musique d'un autre serveur Sonar

Statut : fait. Revue sécurité indépendante faite le 25 décembre 2026 (MIME pochette déduit des octets + `nosniff`, rejet des segments `.`/`..`, trim du nom de pair, court-circuit `unauthorized` ; validation humaine finale par le propriétaire). Décision : [ADR-0034](../adr/0034-federation-de-serveurs.md). Règles : [S27](../spec/features/S27-federation.md).

## Objectif

Relier deux serveurs pour que la musique de l'un apparaisse dans l'autre tant qu'il est allumé, selon S27.

## Lots

- **A. Accès donné** : création et révocation des accès, garde par jeton, catalogue, flux et pochettes.
- **B. Lecture d'un pair** : ajout, vérification, import, disponibilité, relais audio et Subsonic.
- **C. Interface** : section « Serveurs reliés » des réglages, en français et en anglais.

## Critères d'acceptation

- Deux serveurs réels, reliés par HTTP dans un test : la piste du second se liste, se lit entièrement et par plage depuis le premier.
- Le second s'arrête : la piste est masquée, garde son `id`, ses tags et sa place dans une playlist ; il redémarre : elle revient.
- Reliés dans les deux sens, aucun des deux ne réexporte la musique de l'autre.
- Un fichier présent des deux côtés n'apparaît qu'une fois, et reste lisible si la copie locale disparaît.
- Un jeton révoqué ou absent donne `401` ; un jeton de fédération n'ouvre aucune autre route ; une session n'ouvre pas les routes de fédération.
- Un scan local ne masque, ne supprime et n'analyse aucune piste importée.
- Aucun jeton n'apparaît dans une réponse autre que sa création, ni en clair en base.

## Vérification

```sh
pnpm check
pnpm conformance
```

Import mesuré de 50 000 pistes pendant que des playlists sont créées : 6,7 s, aucune écriture refusée, la plus lente en 90 ms.

## Limite connue

Si le pair change l'artiste ou l'album d'une piste, l'ancien artiste ou album peut rester en base sans piste.
