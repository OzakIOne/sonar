# Streamrip plugin

A TypeScript and Effect port of [streamrip](https://github.com/nathom/streamrip) (branch `dev`, 2.2.0), packaged as a Sonar plugin with a matching `rip` CLI.

It downloads tracks, albums, playlists, artist discographies and label catalogues from Qobuz, Tidal, Deezer and SoundCloud. It resolves last.fm playlists, converts audio with ffmpeg, embeds tags and cover art, and records what it downloaded so repeats are skipped.

## Enabling it

The plugin is discovered from `SONAR_PLUGINS_DIR` (default `./plugins`). Sonar reads `plugin.json`, imports `plugin.ts` with Node type stripping, and exposes every declared action over `POST /api/v1/plugins/streamrip/actions/<name>`.

The plugin stores its configuration in Sonar plugin storage (`state.json`) and its download database in `data/plugins/streamrip/downloads.db`.

## Actions

| Action | Input | Result |
| --- | --- | --- |
| `download` | `{ url?, urls?, quality?, codec?, source? }` | One download result per URL, or `{ results }` |
| `file` | `{ path?, urls? }` | Downloads every URL in the file or array |
| `id` | `{ source, mediaType, id, quality? }` | Downloads one item by id |
| `lastfm` | `{ url, source? }` | Resolves a last.fm playlist without downloading |
| `search` | `{ source, mediaType, query, limit? }` | Search results |
| `resolve` | `{ url }` | Metadata for a URL |
| `repair` | none | Retries the failed downloads table |
| `database` | `{ op: "list" \| "clear-downloads" \| "clear-failed" \| "remove-failed", id? }` | Database contents or an empty result |
| `downloaded` | none | Downloaded track ids |
| `failed` | none | Failed downloads |
| `sources` | none | Login status per source and the effective config |
| `config` | `{ credentials?, quality?, downloadsFolder?, patch? }` | Reads or updates the config |

`mediaType` is one of `track`, `album`, `playlist`, `artist`, `label`. `source` is one of `qobuz`, `tidal`, `deezer`, `soundcloud`.

## CLI

```bash
node plugins/streamrip/src/cli.ts --help
pnpm --filter @sonar/plugin-streamrip rip --help
```

Commands mirror upstream `rip`:

```text
rip url <url...> [--quality N] [--codec NAME] [--folder PATH] [--no-db]
rip file <path> [options]
rip id <source> <mediaType> <id> [options]
rip search <source> <mediaType> <query> [--num-results N] [--output-file PATH]
rip lastfm <playlist-url> [--source NAME]
rip repair
rip database <list|clear-downloads|clear-failed|remove-failed> [id]
rip config <show|path|reset|set> [json]
rip sources
```

The CLI reads and writes `$XDG_CONFIG_HOME/streamrip/config.json` by default. Use `--config PATH` or `STREAMRIP_CONFIG` to change it. Command results go to stdout as JSON, logs go to stderr.

## Configuration

```json
{
  "config": {
    "downloadsFolder": "/music/streamrip",
    "sourceSubdirectories": true,
    "discSubdirectories": true,
    "concurrency": true,
    "maxConnections": 10,
    "requestsPerMinute": 60,
    "verifySsl": true,
    "lowerQualityIfNotAvailable": true,
    "defaultQuality": 2,
    "qobuz": {
      "useAuthToken": false,
      "emailOrUserId": "you@example.com",
      "passwordOrToken": "md5-or-token",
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
      "tokenExpiry": "",
      "quality": 3
    },
    "deezer": { "arl": "", "quality": 2, "useDeezloader": false },
    "soundcloud": { "clientId": "", "appVersion": "", "quality": 0 },
    "conversion": { "enabled": false, "codec": "flac", "samplingRate": 48000, "bitDepth": 16 },
    "artwork": {
      "embed": true,
      "embedSize": "large",
      "embedMaxWidth": -1,
      "saveArtwork": true,
      "savedMaxWidth": -1
    },
    "metadata": { "setPlaylistToAlbum": false, "renumberPlaylistTracks": false, "exclude": [] },
    "filters": {
      "extras": false,
      "repeats": false,
      "nonAlbums": false,
      "features": false,
      "nonStudioAlbums": false,
      "nonRemaster": false
    },
    "filepaths": {
      "addSinglesToFolder": true,
      "folderFormat": "{albumartist} - {title} ({year})",
      "trackFormat": "{tracknumber}. {title}",
      "restrictCharacters": true,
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
- Search is non-interactive: results are returned as JSON, and the CLI writes them with `--output-file`.
- Sonar runs the downloader in-process, so there are no terminal progress bars.
- Sampling rates are always in kHz (`44.1`, `96`), so upstream's default `{sampling_rate}kHz` folder token reads correctly for every source. Upstream mixes Hz for Tidal and Deezer with kHz for Qobuz.
- `filters.nonRemaster` keeps albums that are *not* remasters, which is what the name says. Upstream keeps only remasters.
- `filters.nonAlbums` drops EPs and singles, as its documentation promises. Upstream ships the predicate but never calls it, so the setting does nothing there.
- `downloadable` for Qobuz is a plain download. Upstream's code path has no decryption step either; an earlier revision of this port applied an AES pass that could silently corrupt a FLAC stream, and it is gone.
- Qobuz login follows upstream: with `useAuthToken: false`, `emailOrUserId` and `passwordOrToken` are exchanged against `user/login` and the returned token is used for every request. With `useAuthToken: true`, `passwordOrToken` is the token. A config that only carries a token and no `emailOrUserId` keeps working without a login round trip.
- `verifySsl` is accepted for compatibility but not applied. Node's `fetch` has no per-request TLS toggle, and the port does not ship a custom dispatcher. Behind an intercepting proxy, point `NODE_EXTRA_CA_CERTS` at the proxy CA instead.
- `lowerQualityIfNotAvailable: false` makes a request fail when the source cannot serve the requested quality, instead of quietly falling back to a lower one. Upstream defaults it to `true` and only wires it for Deezer; here it covers Deezer and Tidal.

## Verification

```bash
pnpm exec vitest run plugins/streamrip/src
pnpm exec tsc -p plugins/tsconfig.json --noEmit
```

The tests exercise URL parsing, metadata mapping, ffmpeg tagging and conversion against real `ffmpeg`, the SQLite download database, config decoding and the CLI.
