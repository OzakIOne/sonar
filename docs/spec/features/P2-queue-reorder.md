# Spec — P2 : File d'attente — insertion, clavier et glisser-déposer (S10-001)

Statut : livré par [S10-001](../../tickets/S10-001-queue-reorder-dnd.md).

## Objectif

Compléter la gestion de la file d'attente (`/queue`) avec le glisser-déposer sur les morceaux à venir et vérifier le parcours complet sans souris (insertion depuis la bibliothèque, navigation clavier, réorganisation `Alt+↑`/`Alt+↓`, suppression et vidage).

## Règles métier

- Les morceaux de la section **À suivre** (`upNext`) sont déplaçables par glisser-déposer (`draggable="true"`) dans la liste, en complément des boutons Monter/Descendre et des raccourcis clavier `Alt+ArrowUp` / `Alt+ArrowDown`.
- Le glisser-déposer déclenche le même message `ClickedMove` et la même annonce vocale (`aria-live`) que les boutons/clavier, et respecte le mode aléatoire (`shuffle`).
- La piste en cours de lecture (`current`) reste fixe en tête et n'est pas cible de dépôt.
- Les parcours d'insertion (**Lire ensuite** `enqueueNext`, **Ajouter à la file** `enqueue`) sont accessibles au clavier depuis les listes de pistes.

## Hors périmètre

- Glisser-déposer inter-fenêtres ou depuis la bibliothèque vers la barre de lecture.

## Erreurs attendues

- Dépôt sur la même ligne ou hors liste : ignoré sans effet.
