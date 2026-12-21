# DevTools Sigil

L'app web monte le panneau `@sigil/devtools` en développement uniquement. Il inspecte les acteurs, le routeur, le journal d'événements et le replay depuis la page ouverte.

## Où c'est branché

- `apps/web/src/main.ts` : `DevtoolsPanel.layer` dans les Layers de l'application, derrière `import.meta.env.DEV`. Le build de production ne le charge pas.
- `EventLog.layer()` alimente le journal et `Replay.layer` fournit le time travel ; `sigil/log`, `sigil/replay` et `sigil/router` restent les sources lues par le panneau.

Le panneau est monté mais caché par défaut : l'inspecteur et le journal tournent, rien ne s'affiche. `localStorage.setItem("sonar.devtools", "visible")` puis un rechargement l'affiche, `localStorage.removeItem("sonar.devtools")` le recache. `VITE_SONAR_DEVTOOLS=off` retire le panneau. `playwright.config.ts` le pose pour les E2E afin que l'overlay ne recouvre pas les actions d'en-tête de page.

## Utilisation

```bash
pnpm --filter @sonar/web dev
```

Le panneau s'affiche dans un shadow root (`<sigil-devtools>`), donc les styles de la page ne le touchent pas et ses interactions n'atteignent pas l'app.

Aucun serveur MCP séparé n'est branché aujourd'hui : le panneau vit dans la page et ne démarre pas de port supplémentaire avec `vite dev`.

## Pièges

- **Port applicatif** : si 3000 est pris, Vite décale l'app sur un port suivant ; ouvrir l'URL affichée par Vite.
- **Sécurité** : le panneau reste local à la page et au runtime de développement ; ne pas l'activer dans un build de production.
- **Deux serveurs dev** : Vite 8 refuse un second processus sur le même projet (`Found another Vite dev process for this project`).
