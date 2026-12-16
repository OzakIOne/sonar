# Ticket S18-010 — Panneau dédié pour le plugin streamrip

Statut : fait. Vérifié par `pnpm check` et `pnpm --filter @sonar/web build`.

## Objectif

Exposer les options et actions utiles de `streamrip` dans un panneau dédié sur `/plugins/streamrip`, comme `yt-dlp`, sans remplacer le lanceur d'actions brut ni ajouter de route au contrat.

## Critères d'acceptation

1. `/plugins/streamrip` rend un panneau dédié au-dessus du lanceur JSON, qui reste disponible pour `file`, `id`, `lastfm`, `search`, `resolve` et les opérations de base non exposées.
2. Le formulaire de téléchargement accepte une ou plusieurs URL, une qualité `0` à `4`, un codec, une source Last.fm et une source de repli, puis envoie ces valeurs à `download` et affiche les fichiers et erreurs par URL.
3. Le formulaire de réglages charge la configuration, conserve les champs masqués (`samplingRate`, `bitDepth`, tailles de pochette), enregistre via `config` avec un `patch` et affiche les erreurs du plugin.
4. La carte **Sources & connexion** vérifie `sources`, affiche l'état de chaque fournisseur et enregistre des identifiants via `login` seulement quand les champs sont complets ; un clic avec des champs vides vérifie les identifiants déjà enregistrés et les secrets sont effacés après succès.
5. La carte **Historique & réparation** lit `database` (`list`), affiche téléchargements, échecs et quarantaine, et relance `repair`.
6. Une réponse d'action `{ error }` affiche le message du plugin au lieu d'une erreur de décodage générique.
7. Les tests web et serveur couvrent le panneau et la forme du patch de configuration complète ; `pnpm check` et `pnpm --filter @sonar/web build` passent.

## Commande de vérification

```bash
pnpm check && pnpm --filter @sonar/web build
```
