# sonar MCP — la bibliothèque et les tags pour un LLM

Serveur **Model Context Protocol** (stdio) qui expose sonar à un client LLM : recherche, lecture, tags, playlists, requêtes DSL, acquisition explicite. Le serveur ne fait que parler à l'API sonar avec un compte owner ; il ne duplique aucune logique métier.

## Lancer

```bash
SONAR_URL=http://127.0.0.1:8080 \
SONAR_USERNAME=owner \
SONAR_PASSWORD='...' \
pnpm --filter @sonar/mcp start
```

Variables :

| Variable | Rôle |
| --- | --- |
| `SONAR_URL` | base URL de l'API (défaut `http://127.0.0.1:8080`) |
| `SONAR_USERNAME` / `SONAR_PASSWORD` | compte owner utilisé pour se connecter au démarrage |
| `SONAR_MCP_READ_ONLY=1` | n'expose que les outils de lecture ; toute mutation est refusée |

Le serveur écrit ses logs sur **stderr** ; stdout est réservé au protocole MCP. L'instance doit déjà avoir un owner (`POST /auth/setup` ou écran de connexion).

## Configuration client

Exemple générique (Claude Desktop, DSH, autres clients MCP stdio) :

```json
{
  "mcpServers": {
    "sonar": {
      "command": "node",
      "args": ["/Users/clementcouriol/dev/sonar/apps/mcp/src/main.ts"],
      "env": {
        "SONAR_URL": "http://127.0.0.1:8080",
        "SONAR_USERNAME": "owner",
        "SONAR_PASSWORD": "<secret>",
        "SONAR_MCP_READ_ONLY": "1"
      }
    }
  }
}
```

Ne commite jamais le mot de passe : préfère une variable d'environnement ou le gestionnaire de secrets du client. Si l'instance est derrière Tailscale, `SONAR_URL` peut pointer vers `https://<machine>.<tailnet>.ts.net`.

## Outils

**Lecture** : `server_status`, `search_library`, `list_tracks`, `get_track`, `list_albums`, `get_album`, `list_artists`, `get_artist`, `list_tags`, `get_track_tags`, `list_playlists`, `get_playlist`, `resolve_playlist`, `run_query`, `recent_plays`, `discover_music`, `stream_url`.

**Écriture** (désactivée en read-only) : `create_tag`, `set_track_tags`, `create_playlist`, `add_playlist_item`, `remove_playlist_item`, `request_acquisition`.

`set_track_tags` remplace **toutes** les assertions manuelles de la piste (les assertions `auto` et `import` survivent) ; l'outil est annoté destructif. `request_acquisition` ne télécharge rien sans appel explicite.

## Sécurité

- Le mot de passe est lu depuis l'environnement, jamais journalisé.
- Aucun outil d'administration (scan, purge du cache, suppression de tag, imports) n'est exposé.
- Recommandé : `SONAR_MCP_READ_ONLY=1` pour un LLM qui doit seulement chercher et proposer.
- Le serveur MCP tourne sur la machine de l'utilisateur ; il n'ouvre aucun port.

## Tests

L'intégration vit dans `apps/server-effect/src/http/mcp.integration.test.ts` : vrai handler HTTP, vrai client MCP en transport mémoire, parcours recherche → tag → playlist → requête, et refus des mutations en read-only.
