# Ticket S20-002 — Panneau dédié pour le plugin yt-dlp

Statut : fait. Vérifié par `pnpm check` et `pnpm --filter @sonar/web build`.

## Objectif

Exposer les options et actions utiles de `yt-dlp` dans un panneau dédié sur `/plugins/yt-dlp`, sans remplacer la surface d'actions brute ni ajouter de route au contrat.

## Dépendances

- [Spec S20 — Plugin yt-dlp](../spec/features/S20-plugin-yt-dlp.md)
- [Ticket S20-001 — Brancher yt-dlp comme plugin](S20-001-plugin-yt-dlp.md)

## Critères d'acceptation

1. `/plugins/yt-dlp` rend un panneau dédié au-dessus du lanceur d'actions JSON, qui reste disponible pour `info` et `search`.
2. Le formulaire de téléchargement accepte une URL, un format parmi `best`, `flac`, `m4a`, `mp3`, `opus`, `ogg` et `wav`, et les options pochette, métadonnées et playlist ; il envoie ces valeurs à `download`.
3. Le formulaire de réglages charge les huit clés de `config`, les enregistre par `patch`, convertit les champs proxy et cookies vides en `null` et met à jour le formulaire de téléchargement après enregistrement.
4. La liste des tâches affiche état, avancement, message de blocage, fichiers et erreur, se rafraîchit tant qu'une tâche tourne, permet d'annuler une tâche en cours et signale un refus d'annulation.
5. Le panneau lance `doctor` et affiche `ready`, les versions Python et yt-dlp ainsi que le chemin `ffmpeg`.
6. Une réponse d'action `{ error, code }` affiche le message du plugin au lieu d'une erreur de décodage générique.
7. Les tests web et serveur couvrent le panneau et la forme du patch de configuration complète ; `pnpm check` et `pnpm --filter @sonar/web build` passent.

## Commande de vérification

```bash
pnpm check && pnpm --filter @sonar/web build
```
