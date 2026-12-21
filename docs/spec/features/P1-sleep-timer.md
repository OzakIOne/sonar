# P1 — Minuteur de sommeil

Statut : livré par [S7-002](../../tickets/S7-002-sleep-timer.md).

Premier ticket du lot P1 de l'[issue #1](https://github.com/OzakIOne/sonar/issues/1). Les réglages de lecture et la file sont déjà locaux au navigateur. Le minuteur évite de laisser la lecture continuer après s'être endormi, sans perdre sa place ni sa file.

## Parcours

- Dans **Réglages → Lecture**, je saisis une durée libre en minutes entières positives puis je valide au clavier ou à la souris. L'état visible indique la date et l'heure d'arrêt prévues. Le délai s'écoule même si je mets moi-même la lecture en pause.
- Je peux choisir **Arrêter en fin de piste** à la place. Le minuteur attend la prochaine fin naturelle, même après un changement manuel de piste et même quand la répétition de piste est active. Un saut à la fin exacte ne déclenche pas le minuteur à lui seul.
- Je peux annuler sans modifier la lecture. Activer un mode remplace l'autre. Les commandes gardent leurs libellés, et l'état est visible et annoncé sans compte à rebours intrusif.

## Règles et erreurs

- Une échéance est un instant absolu, conservé au rechargement. Retard d'un callback ou suspension du navigateur : vérifier l'échéance au premier signal disponible. Une échéance passée au rechargement est supprimée et ne lance pas la lecture.
- Une expiration, y compris en fin de piste, désarme le minuteur et met le lecteur en pause sans modifier le contenu, l'ordre ou la piste sélectionnée de la file. La fin de piste ne peut ni enchaîner ni répéter.
- Une entrée vide, non entière, non positive ou trop grande pour représenter l'échéance est refusée, avec une erreur liée au champ et sans modifier le minuteur actif. Un enregistrement local illisible est ignoré ; si le stockage est indisponible, le minuteur fonctionne pendant la page courante.

## Hors périmètre

Synchronisation entre onglets ou appareils, intervention pendant une suspension où le navigateur n'exécute aucun JavaScript, préréglages, compte à rebours, nouveau panneau, notifications et changements du contrat réseau.
