# Streamrip plugin

A TypeScript and Effect port of [streamrip](https://github.com/nathom/streamrip) (branch `dev`, 2.2.0), packaged as a Sonar plugin with a matching `rip` CLI.

It downloads tracks, albums, playlists, artist discographies and label catalogues from Qobuz, Tidal, Deezer and SoundCloud. It resolves last.fm playlists, converts audio with ffmpeg, embeds tags and cover art, and records what it downloaded so repeats are skipped.

## Enabling it

The plugin is discovered from `SONAR_PLUGINS_DIR` (default `./plugins`). Sonar reads `plugin.json`, imports `plugin.ts` with Node type stripping, and exposes every declared action over `POST /api/v1/plugins/streamrip/actions/<name>`.

The plugin stores its configuration in Sonar plugin storage (`state.json`) and its download database in `data/plugins/streamrip/downloads.db`.

Downloads land in the server's effective inbox by default (`context.inboxDir`: `SONAR_INBOX_DIR` when set, else the path chosen in Settings → Library, else `./data/inbox`), and every download that writes at least one file asks Sonar for an incremental library scan, so new albums appear without a manual scan. A `downloadsFolder` saved in the config before this default keeps winning: clear it, or point it at the inbox, to get automatic imports.

## Actions

| Action | Input | Result |
| --- | --- | --- |
| `download` | `{ url?, urls?, quality?, codec?, source?, fallbackSource? }` | One download result per URL, or `{ results }` |
| `file` | `{ path?, urls? }` | Downloads every URL in the file, or the JSON entries written by `search --output-file` |
| `id` | `{ source, mediaType, id, quality?, codec? }` | Downloads one item by id |
| `lastfm` | `{ url, source?, fallbackSource? }` | Resolves a last.fm playlist without downloading |
| `search` | `{ source, mediaType, query, limit? }` | Search results |
| `resolve` | `{ url }` | Metadata for a URL |
| `repair` | none | Retries the failed downloads table |
| `database` | `{ op: "list" \| "clear-downloads" \| "clear-failed" }`, or `{ op: "remove-failed", source, mediaType, id }` | `{ downloads, failed, quarantined }` for `list`, `{ cleared: true }` for the clears, `{ removed: n }` for `remove-failed` |
| `downloaded` | none | Downloaded entries, keyed by `source`, `mediaType` and `id` |
| `failed` | none | Failed downloads, same key |
| `sources` | none | Login status per source and the effective config, with every secret masked |
| `config` | `{ credentials?, quality?, downloadsFolder?, patch? }` | Reads or updates the config; what comes back has every secret masked |
| `login` | `{ source, credentials? }` | Checks a source login and stores the credentials once the source accepts them |

`mediaType` is one of `track`, `album`, `playlist`, `artist`, `label`. `source` is one of `qobuz`, `tidal`, `deezer`, `soundcloud`.

## Interface web

`/plugins/streamrip`, réservé au propriétaire, ajoute au-dessus du lanceur d'actions brut un panneau dédié :

- **Télécharger de la musique** : une ou plusieurs URL (une par ligne), qualité `0` à `4` et codec en surcharge, source Last.fm et source de repli ; le dernier résultat liste les fichiers écrits et les échecs ;
- **Réglages par défaut** : dossier de téléchargement, qualité et codec de conversion, pochette, filtres d'album, sources Last.fm, concurrence, connexions et requêtes par minute ; les réglages masqués et les secrets ne sont pas renvoyés au formulaire ;
- **Sources & connexion** : vérifie l'état des quatre fournisseurs, puis enregistre des identifiants après validation ; laisser les champs vides vérifie les identifiants déjà enregistrés, et les secrets sont effacés du formulaire après succès ;
- **Historique & réparation** : compte les téléchargements enregistrés, les échecs et la quarantaine, et relance `repair`.

Les autres actions (`file`, `id`, `lastfm`, `search`, `resolve`, `database` avec `clear-downloads`/`clear-failed`/`remove-failed`) restent disponibles dans le lanceur d'actions JSON.

## CLI

```bash
node plugins/streamrip/src/cli.ts --help
pnpm --filter @sonar/plugin-streamrip rip --help
```

Commands mirror upstream `rip`:

```text
rip [options] url <url...>
rip [options] file <path>
rip [options] id <source> <mediaType> <id>
rip [options] search <source> <mediaType> <query> [--first | --output-file PATH]
rip [options] lastfm <playlist-url> [--source NAME] [--fallback-source NAME]
rip [options] repair
rip [options] database <list|browse|clear-downloads|clear-failed>
rip [options] database remove-failed <source> <mediaType> <id>
rip [options] config <show|path|open|reset|set> [json]
rip [options] login <source> [credential options]
rip [options] sources
```

Options are accepted before or after the command, by long name or by the upstream short alias: `-q/--quality`, `-c/--codec`, `-f/--folder`, `-n/--num-results`, `-o/--output-file`, `-ndb/--no-db`, `-fs/--fallback-source`, plus `--no-ssl-verify` and `--config PATH`.

The CLI reads and writes `$XDG_CONFIG_HOME/streamrip/config.json` by default, and creates it on first launch. Use `--config PATH` or `STREAMRIP_CONFIG` to change it. Command results go to stdout as JSON, logs go to stderr. `rip config open` launches `$VISUAL` or `$EDITOR` on the file, and `rip config reset` keeps the previous contents in `config.json.bak`.

## Configuration

```json
{
  "config": {
    "downloadsFolder": "/music/streamrip",
    "sourceSubdirectories": false,
    "discSubdirectories": true,
    "concurrency": true,
    "maxConnections": 6,
    "requestsPerMinute": 60,
    "verifySsl": true,
    "lowerQualityIfNotAvailable": true,
    "defaultQuality": 2,
    "qobuz": {
      "useAuthToken": false,
      "emailOrUserId": "",
      "passwordOrToken": "",
      "appId": "",
      "secrets": [],
      "quality": 3,
      "downloadBooklets": true
    },
    "tidal": {
      "userId": "",
      "countryCode": "US",
      "accessToken": "",
      "refreshToken": "",
      "tokenExpiry": "0",
      "quality": 3
    },
    "deezer": { "arl": "", "quality": 2, "useDeezloader": false },
    "soundcloud": { "clientId": "", "appVersion": "", "quality": 0 },
    "conversion": { "enabled": false, "codec": "alac", "samplingRate": 48000, "bitDepth": 24 },
    "artwork": {
      "embed": true,
      "embedSize": "large",
      "embedMaxWidth": -1,
      "saveArtwork": true,
      "savedMaxWidth": -1
    },
    "metadata": { "setPlaylistToAlbum": true, "renumberPlaylistTracks": true, "exclude": [] },
    "filters": {
      "extras": false,
      "repeats": false,
      "nonAlbums": false,
      "features": false,
      "nonStudioAlbums": false,
      "nonRemaster": false
    },
    "filepaths": {
      "addSinglesToFolder": false,
      "folderFormat": "{albumartist} - {title} ({year}) [{container}] [{bit_depth}B-{sampling_rate}kHz]",
      "trackFormat": "{tracknumber:02}. {artist} - {title}{explicit}",
      "restrictCharacters": false,
      "truncateTo": 120
    },
    "database": {
      "downloadsEnabled": true,
      "failedDownloadsEnabled": true,
      "path": ""
    },
    "lastfm": { "source": "", "fallbackSource": "" }
  }
}
```

Quality is `0` to `4`:

| Quality | Audio | Sources |
| --- | --- | --- |
| 0 | 128 kbps MP3 or AAC | Deezer, Tidal, SoundCloud |
| 1 | 320 kbps MP3 or AAC | Deezer, Tidal, Qobuz, SoundCloud |
| 2 | 16 bit, 44.1 kHz | Deezer, Tidal, Qobuz, SoundCloud |
| 3 | 24 bit, up to 96 kHz | Tidal, Qobuz, SoundCloud |
| 4 | 24 bit, up to 192 kHz | Qobuz |

`codec` values are `flac`, `alac`, `opus`, `mp3`, `vorbis` and `aac`. Passing `codec` to `download` enables conversion for that request.

## How it differs from upstream

- Configuration is JSON in Sonar plugin storage or a JSON file for the CLI. Upstream uses TOML.
- Tagging and conversion run through `ffmpeg` instead of `mutagen` and `Pillow`. Tags are written after conversion so the final file keeps them.
- Spotify, Apple Music and YouTube URLs are rejected. Upstream also only supports last.fm playlists for those services.
- Tidal video URLs (`/video/`) are not parsed. Upstream accepts them but has no video metadata path.
- Search is non-interactive: results are returned as JSON, and the CLI writes them with `--output-file`. `rip file` reads that file back, and also accepts upstream's `{source, media_type, id, desc}` entries.
- Sonar runs the downloader in-process, so there are no terminal progress bars.
- Sampling rates are always in kHz (`44.1`, `96`), so upstream's default `{sampling_rate}kHz` folder token reads correctly for every source. Upstream mixes Hz for Tidal and Deezer with kHz for Qobuz.
- `filters.nonRemaster` keeps albums that are *not* remasters, which is what the name says. Upstream keeps only remasters.
- `filters.nonAlbums` drops EPs and singles, as its documentation promises. Upstream ships the predicate but never calls it, so the setting does nothing there.
- `downloadable` for Qobuz is a plain download. Upstream's code path has no decryption step either; an earlier revision of this port applied an AES pass that could silently corrupt a FLAC stream, and it is gone.
- Qobuz login follows upstream: with `useAuthToken: false`, `emailOrUserId` and `passwordOrToken` are exchanged against `user/login` and the returned token is used for every request. With `useAuthToken: true`, `passwordOrToken` is the token. A config that only carries a token and no `emailOrUserId` keeps working without a login round trip.
- `verifySsl: false`, and `--no-ssl-verify` on the CLI, are accepted and then ignored: Node's `fetch` cannot disable certificate checks for one request, and the process-wide `NODE_TLS_REJECT_UNAUTHORIZED=0` this port used to set was removed because it also disabled verification for every other client in the host process. The CLI prints a line saying so, and the HTTP layer logs `http.verify_ssl_ignored` once. To trust a private CA, point `NODE_EXTRA_CA_CERTS` at it.
- `lowerQualityIfNotAvailable: false` makes a request fail when the source cannot serve the requested quality, instead of quietly falling back to a lower one. Upstream defaults it to `true` and only wires it for Deezer; here it covers Deezer, Tidal and Qobuz.
- Credentials are never prompted for. Upstream drops into an interactive prompt when a client is not logged in and writes the answer back to its TOML file. Here the check is explicit: `rip login <source>` reads the credentials from flags or `STREAMRIP_*` environment variables, the `login` action does the same from Sonar's settings, and both store them only once the source accepts them. Tidal's device-code flow is not implemented, so paste an access or refresh token.
- Refreshed Tidal, Deezer and SoundCloud tokens live in a process-wide cache, not in the config file. Sonar owns the settings document, so the plugin will not rewrite it; a restart re-runs the refresh from the configured refresh token or ARL.
- A few upstream config keys have no equivalent and are dropped without warning when a TOML-era file is pasted in: `[cli]`, `[misc]`, `deezer.deezloader_warnings`, `conversion.lossy_bitrate`, and the split `downloads_path` / `failed_downloads_path` pair. `database.path` holds one SQLite file, and `database.failedDownloadsEnabled` decides whether the failed table is used at all.
- `deezer.useDeezloader` and `tidal.downloadVideos` are accepted and do nothing, as they do upstream: upstream's `client/deezer.py` has no deezloader path, so 320 kbps MP3 without an ARL is unavailable either way, and upstream's `GenericURL.into_pending` raises `NotImplementedError` for Tidal videos. `conversion.lossyBitrate` is dropped because upstream parses `lossy_bitrate` and never passes it to ffmpeg; the codec defaults that actually run are upstream's: mp3 `-q:a 0`, vorbis `-q:a 6`, opus `-b:a 128k`, aac `-b:a 256k`.
- A failed row is identified by `(source, mediaType, id)`, like upstream's `remove_failed(source, media_type, id)` and its composite primary key. `rip database remove-failed` and the `database` action therefore take the three values: an id alone used to delete the failed row of every provider at once. `database list` prints the same three fields for downloaded and failed rows, so two providers sharing an id stay distinguishable.

## Verification

```bash
pnpm exec vitest run plugins/streamrip/src
pnpm exec tsc -p plugins/tsconfig.json --noEmit
```

The tests exercise URL parsing, metadata mapping, ffmpeg tagging and conversion against real `ffmpeg`, the SQLite download database, config decoding and the CLI.
