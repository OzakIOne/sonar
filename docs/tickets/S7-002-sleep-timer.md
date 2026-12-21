# S7-002. Mettre la lecture en pause avec le minuteur de sommeil

Statut : fait. Prouvé par [`player.test.ts`](../../apps/web/src/lib/player.test.ts).

Voir la [spec P1](../spec/features/P1-sleep-timer.md) et l'[issue #1](https://github.com/OzakIOne/sonar/issues/1).

## Objectif et dépendances

Éviter de prolonger une écoute sans vider la file. Dépend uniquement du lecteur web, de son stockage local et de la section Lecture des réglages. Le contrat HTTP reste gelé sans modification.

## Plan

1. Ajouter au lecteur un état observable : inactif, échéance absolue ou prochaine fin de piste. Conserver les modes actifs dans le stockage local du lecteur. Réconcilier la date système au réveil et lors des événements audio plutôt que de soustraire des ticks.
2. Intercepter la fin naturelle avant le choix de répétition ou de piste suivante. Garder les actions de navigation manuelle séparées.
3. Ajouter un sous-panneau dans la section Lecture, avec le formulaire et les boutons existants. Utiliser `Validation` pour le champ et afficher le mode actif avec une action d'annulation. Le même panneau sert sur mobile et ordinateur.
4. Vérifier le lecteur en tests unitaires avec une horloge contrôlée et dans Chromium avec une vraie lecture audio. Faire relire le changement, réversible sans migration.

## Critères d'acceptation

- Une durée valide arme le minuteur ; une entrée invalide ne change pas le mode. Le formulaire est utilisable au clavier et associe l'erreur au champ.
- Le rechargement conserve les deux modes actifs. Une échéance dépassée est consommée, sans relancer la lecture ; l'annulation est persistée.
- Pendant une lecture, une échéance écoulée met en pause la même piste avec sa file intacte. La reprise du navigateur après l'échéance rattrape le retard sans enchaîner.
- Une fin naturelle arrête la piste, même en répétition de piste et avec une piste suivante. Suivant et recherche dans la piste n'arment ni ne consomment le minuteur. Annuler rétablit le comportement normal de fin de piste.

## Vérification

```sh
pnpm check
pnpm test apps/web/src/lib/player.test.ts
pnpm e2e apps/web/e2e/sleep-timer.spec.ts
SONAR_BASE_URL="$BACKEND_TEST_URL" pnpm conformance
```

Exécuter la conformité pour chaque backend selon le [guide de vérification](../verification.md).

## Hors périmètre

Aucune autre entrée du lot P1 ; pas de synchronisation entre appareils, de nouveau contrat, de dépendance ni de migration.
