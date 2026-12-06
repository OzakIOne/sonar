# ADR-0016. Garder la lecture du salon sur l'appareil hôte

Statut : accepté le 6 décembre 2026 — implémenté sur `main` (lot P5, contrat OpenAPI 1.2.0, migration `8_social_rooms` validée).

## Contexte

P4 transfère le contrôle entre lecteurs d'un même compte. P5 doit donner à deux comptes le droit de modifier une même file, sans leur donner accès aux données privées l'un de l'autre. Faire jouer chaque appareil en même temps ajouterait des règles d'horloge, de rattrapage et de prise de contrôle qui ne sont pas nécessaires pour coéditer la file.

## Décision

Les navigateurs du salon partagent la file à venir, pas la lecture audio. Seul l'hôte joue le son et décide de démarrer la prochaine piste. Le serveur fixe l'ordre des modifications par version de file. L'invitation est liée à un compte du même serveur. Elle n'étend pas les droits de P4 ou des extensions.

La fusion de goûts est un partage distinct. Elle requiert l'accord des deux comptes et ne lit que les favoris pour cette première version. Le résultat ne transmet ni les listes brutes, ni l'historique, ni l'attribution d'une piste à une personne. Les utilisateurs sont informés que le résultat peut tout de même révéler une préférence.

## Conséquences

Un invité n'entend pas la session sur son propre appareil. Une coupure côté hôte ne déclenche pas d'élection ni de transfert vers l'invité. Révoquer un accès empêche les nouvelles lectures côté serveur ; cela n'efface pas un résultat déjà vu. Voir la [spec P5](../spec/features/P5-social.md) pour les parcours et limites.
