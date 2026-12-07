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
| `SONAR_MCP_READ_ONLY=1` | n'enregistre que les outils de lecture ; les outils d'écriture sont absents de `tools/list` et un appel direct échoue sans écrire |

Le serveur écrit ses logs sur **stderr** ; stdout est réservé au protocole MCP. L'instance doit déjà avoir un owner (`POST /auth/setup` ou écran de connexion).

## Mode HTTP (client distant, token)

```bash
SONAR_URL=http://127.0.0.1:8080 \
SONAR_USERNAME=owner SONAR_PASSWORD='...' \
SONAR_MCP_TOKEN='au moins 16 caractères' \
SONAR_MCP_HTTP_PORT=8090 \
pnpm --filter @sonar/mcp start:http
```

- endpoint : `POST http://127.0.0.1:8090/mcp` (Streamable HTTP, HTTP/JSON) ;
- auth : `Authorization: Bearer <SONAR_MCP_TOKEN>` — un token absent ou faux répond **401** ;
- sessions MCP : en-tête `mcp-session-id` renvoyé par `initialize`, à réutiliser pour les appels suivants ; session inconnue ou expirée → **404** ; une session inactive depuis 30 minutes est oubliée et le nombre de sessions est plafonné à 32, la moins récemment vue étant évincée ;
- corps de requête : refusé au-delà de 1 Mo par **413**, sans être bufferisé ;
- session sonar expirée : un **401** de l'API déclenche une reconnexion et un rejeu unique de la requête ; un second 401 est remonté tel quel ;
- écriture autorisée par défaut (création de tags, application de tags, playlists, acquisition explicite) : c'est le mode « modification par prompt LLM ». `SONAR_MCP_READ_ONLY=1` reste disponible pour un bot explorateur ;
- `SONAR_MCP_HTTP_HOST` permet de choisir l'interface d'écoute (loopback par défaut ; Tailscale si voulu).

Exemple minimal :

```bash
curl -i -X POST http://127.0.0.1:8090/mcp \
  -H "Authorization: Bearer $SONAR_MCP_TOKEN" \
  -H "Content-Type: application/json" \
  -H "Accept: application/json, text/event-stream" \
  -d '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"curl","version":"0"}}}'
```

Vérifié en smoke : `initialize` 200, `tools/list` → **23 outils**, `create_tag` via HTTP 200, mauvais token → 401. Le transport lui-même est couvert par `apps/mcp/src/http-server.test.ts` (plafond de sessions, expiration, corps trop gros) et `apps/mcp/src/api.test.ts` (rejeu sur 401).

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

**Écriture** (non enregistrée en read-only) : `create_tag`, `set_track_tags`, `create_playlist`, `add_playlist_item`, `remove_playlist_item`, `request_acquisition`.

`set_track_tags` remplace **toutes** les assertions manuelles de la piste (les assertions `auto` et `import` survivent) ; l'outil est annoté destructif. `request_acquisition` ne télécharge rien sans appel explicite.

## Sécurité

- Le mot de passe est lu depuis l'environnement, jamais journalisé.
- Aucun outil d'administration (scan, purge du cache, suppression de tag, imports) n'est exposé.
- Recommandé : `SONAR_MCP_READ_ONLY=1` pour un LLM qui doit seulement chercher et proposer.
- Le serveur MCP tourne sur la machine de l'utilisateur ; il n'ouvre aucun port.

## Tests

L'intégration vit dans `apps/server-effect/src/http/mcp.integration.test.ts` : vrai handler HTTP, vrai client MCP en transport mémoire, parcours recherche → tag → playlist → requête, et lecture de `tools/list` en read-only qui vérifie l'absence des outils d'écriture.
