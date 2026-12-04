# DevTools Effect UI

L'app web monte l'inspecteur Effect UI en développement uniquement. Il donne une timeline de tous les Messages, la chaîne causale (qui a envoyé, quelles Commands, comment elles ont fini), un picker d'élément, du time travel et un serveur MCP pour les agents.

## Où c'est branché

- `apps/web/src/main.ts` : `DevTools.layer({ position: "TopRight" })` derrière `import.meta.env.DEV`. Le build de production ne charge pas le paquet.
- `apps/web/vite.config.ts` : `DevToolsVite.plugin({ port: 4785, dispatch: true })`. Le plugin démarre le serveur MCP avec `vite dev` et injecte une balise `<meta>` que l'overlay lit pour s'y connecter.

Le bouton de l'inspecteur apparaît en haut à droite. Il compte les entrées depuis la dernière fermeture du panneau ; un clic ouvre la timeline.

`VITE_SONAR_DEVTOOLS=off` retire l'inspecteur et son serveur MCP. `playwright.config.ts` le pose pour les E2E : le bouton recouvrait les actions d'en-tête de page, et le port 4785 entrait en conflit avec un `vite dev` déjà lancé.

`dispatch: true` autorise l'outil MCP `dispatch` à envoyer de vrais Messages (donc à exécuter les vraies Commands). Sans ce flag, l'agent peut tout lire mais pas agir.

## Port

Le défaut du paquet est `4774`, mais d'autres apps Effect UI locales peuvent le prendre (`devtools` du POC Foldkit par exemple). Sonar fixe donc **4785** dans `vite.config.ts` : le port est stable pour que l'entrée MCP du profil DSH le référence en dur.

Si 4785 est occupé, `vite dev` échoue sur `EADDRINUSE` et demande un autre port : changer le port dans les deux endroits (Vite et profil DSH).

## Serveur MCP

Tant que `vite dev` tourne : `http://127.0.0.1:4785/mcp` (Streamable HTTP, loopback uniquement, sans jeton).

Entrée du profil DSH (`~/.dsh/profiles/web/cordis.patch.yml`, plugin `@dshfiles/mcp-servers`) :

```yaml
- id: effect-ui
  name: effect-ui
  serverName: effect-ui
  enabled: true
  transport: streamable-http
  url: http://127.0.0.1:4785/mcp
  headerRefs: {}
```

Les outils enregistrés côté DSH sont préfixés `mcp__effect-ui__*` et lisent l'état de la page ouverte. Ordre d'usage : `list_sessions`, `list_instances`, puis `list_entries` / `get_chain` / `get_state` / `diff_state`. `show_entry` et `resume` pilotent le time travel, `set_recording` filtre le bruit, `find_instances` / `get_picked` relient un élément DOM à son instance, `wait` attend la fin des Commands issues d'une entrée.

Le serveur garde le log en mémoire après un reload ou un onglet fermé ; `find_instances`, `get_picked`, `dispatch`, `show_entry` et `resume` exigent une page ouverte.

## Lancer / rattraper la connexion

```bash
pnpm --filter @sonar/web dev      # démarre Vite et le serveur MCP sur 4785
```

Puis, dans DSH : `Settings → MCP → effect-ui → Refresh` (ou une nouvelle session) pour enregistrer les tools si le serveur n'était pas là au démarrage.

Sans Vite :

```bash
pnpm --filter @sonar/web exec effect-ui-devtools --port 4780 --dispatch
```

et côté app, `DevTools.layer({ server: "http://127.0.0.1:4780" })`.

## Pièges

- **Deux serveurs dev pour le même projet** : Vite 8 refuse le second (`Found another Vite dev process for this project`) ; `--bypass-lock` le permet mais les deux se disputent le port DevTools. Garder une seule instance.
- **Port applicatif** : si 3000 est pris (autre projet), Vite décale l'app (3001, …) mais garde le port DevTools fixe, donc l'entrée MCP reste valide. Ouvrir l'URL affichée par Vite.
- **Sécurité** : le serveur écoute uniquement `127.0.0.1`, refuse les requêtes avec `Origin`, et n'a pas de jeton — comme le serveur de dev Vite, tout utilisateur local peut s'y connecter. Ne l'expose jamais derrière un proxy. `dispatch` peut modifier l'app : ne l'active que sur une instance de dev.
- L'overlay est monté dans une iframe isolée (`MessageLog.noop`), donc les styles de la page ne le touchent pas et ses interactions n'atteignent pas l'app.
