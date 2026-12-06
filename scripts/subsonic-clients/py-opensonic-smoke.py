import asyncio
import json
import os
import subprocess
import sys
import tempfile
import traceback
import urllib.parse
from importlib.metadata import version

from libopensonic import AsyncConnection, errors
from libopensonic.media.media_types import MusicFolder

BASE_URL = urllib.parse.urlsplit(os.environ["SUBSONIC_BASE_URL"])
HOST = f"{BASE_URL.scheme}://{BASE_URL.netloc.rsplit(':', 1)[0] if BASE_URL.port else BASE_URL.netloc}"
PORT = BASE_URL.port or (443 if BASE_URL.scheme == "https" else 80)
SERVER_PATH = BASE_URL.path.strip("/")
OWNER = os.environ["SUBSONIC_OWNER"]
OWNER_PASSWORD = os.environ["SUBSONIC_OWNER_PASSWORD"]
MEMBER = os.environ["SUBSONIC_MEMBER"]
MEMBER_PASSWORD = os.environ["SUBSONIC_MEMBER_PASSWORD"]

results = []


def record(mode, name, ok, detail=""):
    results.append({"mode": mode, "check": name, "ok": ok, "detail": detail})
    print(f"{'PASS' if ok else 'FAIL'} [{mode}] {name} {detail}", flush=True)


async def check(mode, name, coroutine):
    try:
        value = await coroutine
        record(mode, name, True)
        return value
    except Exception as error:
        record(mode, name, False, f"{type(error).__name__}: {error}")
        traceback.print_exc()
        return None


def ffprobe(data):
    with tempfile.NamedTemporaryFile(delete=False) as handle:
        handle.write(data)
        path = handle.name
    try:
        probe = subprocess.run(
            ["ffprobe", "-v", "error", "-show_entries", "stream=codec_name,bit_rate:format=format_name,duration", "-of", "json", path],
            capture_output=True, text=True, check=True,
        )
        decode = subprocess.run(["ffmpeg", "-v", "error", "-i", path, "-f", "null", "-"], capture_output=True, text=True, check=False)
        if decode.returncode != 0 or decode.stderr.strip():
            raise RuntimeError(f"decode failed: {decode.stderr.strip()}")
        return json.loads(probe.stdout)
    finally:
        os.unlink(path)


async def binary(response):
    data = await response.read()
    return response.headers.get("Content-Type", ""), data


async def music_folders(connection):
    response = await connection._handle_info_res(await connection._do_request("getMusicFolders"))
    folders = [MusicFolder.from_dict(entry) for entry in response["musicFolders"]["musicFolder"]]
    assert folders and folders[0].id == 1, folders
    return folders


async def playlist_checks(mode, connection, songs):
    if len(songs) < 3:
        record(mode, "playlists", False, "the album needs at least three tracks")
        return
    name = f"client-smoke-{mode}"
    await check(mode, "createPlaylist", connection.create_playlist(name=name, song_ids=[s.id for s in songs[:2]]))
    playlists = await check(mode, "getPlaylists", connection.get_playlists())
    created = next((p for p in (playlists or []) if p.name == name), None)
    record(mode, "getPlaylists lists created", created is not None)
    if created is not None:
        await check(mode, "updatePlaylist", connection.update_playlist(created.id, name=f"{name}-renamed", comment="smoke", song_ids_to_add=[songs[-1].id], song_indices_to_remove=[0]))
        playlist = await check(mode, "getPlaylist", connection.get_playlist(created.id))
        if playlist is not None:
            entries = [entry.id for entry in (playlist.entry or [])]
            record(mode, "playlist updated", playlist.name == f"{name}-renamed" and playlist.comment == "smoke" and entries == [songs[1].id, songs[-1].id], f"{playlist.name} {entries}")
        await check(mode, "createPlaylist replace", connection.create_playlist(playlist_id=created.id, song_ids=[songs[0].id]))
        await check(mode, "deletePlaylist", connection.delete_playlist(created.id))


async def exercise(mode, connection):
    await check(mode, "ping", connection.ping())
    license_ = await check(mode, "getLicense", connection.get_license())
    record(mode, "license valid", bool(license_ and license_.valid))
    extensions = await check(mode, "getOpenSubsonicExtensions", connection.get_open_subsonic_extensions())
    if extensions is not None:
        record(mode, "extensions include apiKeyAuthentication", any(e.name == "apiKeyAuthentication" for e in extensions))
    await check(mode, "getMusicFolders (client model, see py-opensonic bug)", music_folders(connection))
    artists = await check(mode, "getArtists", connection.get_artists())
    artist_ids = [a.id for index in (artists.index or []) for a in (index.artist or [])] if artists else []
    record(mode, "getArtists non-empty", len(artist_ids) > 0, str(len(artist_ids)))
    artist = await check(mode, "getArtist", connection.get_artist(artist_ids[0])) if artist_ids else None
    album_id = artist.album[0].id if artist and artist.album else None
    album = await check(mode, "getAlbum", connection.get_album(album_id)) if album_id else None
    songs = album.song if album and album.song else []
    record(mode, "getAlbum has songs", len(songs) > 0, str(len(songs)))
    song_id = songs[0].id if songs else None
    if song_id:
        song = await check(mode, "getSong", connection.get_song(song_id))
        if song:
            record(mode, "song typed fields", isinstance(song.duration, int) and isinstance(song.size, int) and song.is_dir is False, f"{song.suffix} {song.content_type} {song.bit_rate}")
    for list_type, extra in [("newest", {}), ("random", {}), ("frequent", {}), ("recent", {}), ("alphabeticalByName", {}), ("alphabeticalByArtist", {}), ("starred", {}), ("byYear", {"from_year": 1900, "to_year": 2100})]:
        await check(mode, f"getAlbumList2 {list_type}", connection.get_album_list2(list_type, size=5, **extra))
    genres = await check(mode, "getGenres", connection.get_genres())
    if genres:
        await check(mode, "getAlbumList2 byGenre", connection.get_album_list2("byGenre", size=5, genre=genres[0].value))
        await check(mode, "getSongsByGenre", connection.get_songs_by_genre(genres[0].value))
    search = await check(mode, "search3", connection.search3("night"))
    if search:
        record(mode, "search3 finds something", bool(search.song or search.album or search.artist))
    await check(mode, "search3 empty query", connection.search3(""))
    await check(mode, "getRandomSongs", connection.get_random_songs(size=3))
    await check(mode, "getIndexes", connection.get_indexes())
    if artist_ids:
        await check(mode, "getMusicDirectory artist", connection.get_music_directory(artist_ids[0]))
    if album_id:
        await check(mode, "getMusicDirectory album", connection.get_music_directory(album_id))
        await check(mode, "getAlbumList newest", connection.get_album_list("newest", size=5))
        covered = [a for a in (await connection.get_album_list2("newest", size=50)) if a.cover_art]
        record(mode, "an album exposes coverArt", bool(covered))
        cover = await check(mode, "getCoverArt", connection.get_cover_art(covered[0].cover_art, size=128)) if covered else None
        if cover is not None:
            content_type, data = await binary(cover)
            record(mode, "getCoverArt is image", content_type.startswith("image/") and len(data) > 100, f"{content_type} {len(data)}B")
    if song_id:
        original = await check(mode, "stream original", connection.stream(song_id))
        if original is not None:
            content_type, data = await binary(original)
            try:
                probe = ffprobe(data)
                record(mode, "stream original decodes", True, f"{content_type} {probe['streams'][0]['codec_name']}")
            except Exception as error:
                record(mode, "stream original decodes", False, str(error))
        transcoded = await check(mode, "stream maxBitRate=96", connection.stream(song_id, max_bit_rate=96))
        if transcoded is not None:
            content_type, data = await binary(transcoded)
            try:
                probe = ffprobe(data)
                record(mode, "stream maxBitRate=96 decodes", True, f"{content_type} {probe['streams'][0]['codec_name']} {probe['format'].get('format_name')}")
            except Exception as error:
                record(mode, "stream maxBitRate=96 decodes", False, str(error))
        ranged = await check(mode, "stream Range", connection.stream(song_id, byte_range="bytes=0-99"))
        if ranged is not None:
            record(mode, "stream Range 206", ranged.status == 206 and len(await ranged.read()) == 100, str(ranged.status))
        downloaded = await check(mode, "download", connection.download(song_id))
        if downloaded is not None:
            await downloaded.read()
        await check(mode, "getLyricsBySongId", connection.get_lyrics_by_song_id(song_id))
        await check(mode, "star", connection.star(sids=[song_id]))
        starred = await check(mode, "getStarred2", connection.get_starred2())
        record(mode, "getStarred2 contains song", bool(starred and any(s.id == song_id for s in (starred.song or []))))
        await check(mode, "unstar", connection.unstar(sids=[song_id]))
        starred = await check(mode, "getStarred2 after unstar", connection.get_starred2())
        record(mode, "getStarred2 empty after unstar", bool(starred is not None and not any(s.id == song_id for s in (starred.song or []))))
        await check(mode, "scrobble now playing", connection.scrobble(song_id, submission=False))
        now_playing = await check(mode, "getNowPlaying", connection.get_now_playing())
        record(mode, "getNowPlaying contains song", bool(now_playing and any(e.id == song_id for e in now_playing)))
        await check(mode, "scrobble submission", connection.scrobble(song_id, submission=True))
        await check(mode, "setRating track", connection.set_rating(song_id, 4))
        await check(mode, "setRating clear", connection.set_rating(song_id, 0))
        if album_id and artist_ids:
            await check(mode, "star album+artist", connection.star(album_ids=[album_id], artist_ids=[artist_ids[0]]))
            starred_legacy = await check(mode, "getStarred", connection.get_starred())
            record(mode, "getStarred contains album+artist", bool(starred_legacy and any(a.id == album_id for a in (starred_legacy.album or [])) and any(ar.id == artist_ids[0] for ar in (starred_legacy.artist or []))))
            await check(mode, "unstar album+artist", connection.unstar(album_ids=[album_id], artist_ids=[artist_ids[0]]))
            await check(mode, "getArtistInfo2", connection.get_artist_info2(artist_ids[0]))
            await check(mode, "getAlbumInfo2", connection.get_album_info2(album_id))
            await check(mode, "getSimilarSongs2", connection.get_similar_songs2(artist_ids[0]))
            await check(mode, "getTopSongs", connection.get_top_songs(artist.name))
        await check(mode, "savePlayQueue", connection.save_play_queue([song_id], current=song_id, position=1200))
        queue = await check(mode, "getPlayQueue", connection.get_play_queue())
        record(mode, "getPlayQueue matches", bool(queue and queue.current == song_id and queue.position == 1200))
        await check(mode, "savePlayQueue clear", connection.save_play_queue([]))
        await check(mode, "createBookmark", connection.create_bookmark(song_id, 3000, comment="smoke"))
        bookmarks = await check(mode, "getBookmarks", connection.get_bookmarks())
        record(mode, "getBookmarks contains song", bool(bookmarks and any(b.entry.id == song_id for b in bookmarks)))
        await check(mode, "deleteBookmark", connection.delete_bookmark(song_id))
        share = await check(mode, "createShare", connection.create_share([song_id], description="smoke"))
        shares = await check(mode, "getShares", connection.get_shares())
        if share:
            share_id = share.id if not isinstance(share, list) else share[0].id
            record(mode, "getShares lists created", bool(shares and any(s.id == share_id for s in shares)))
            await check(mode, "updateShare", connection.update_share(share_id, description="smoke-2"))
            await check(mode, "deleteShare", connection.delete_share(share_id))
        await check(mode, "getScanStatus", connection.get_scan_status())
        await check(mode, "getInternetRadioStations", connection.get_internet_radio_stations())
        await check(mode, "getVideos empty", connection.get_videos())
        await check(mode, "getPodcasts empty", connection.get_podcasts())
        await check(mode, "getChatMessages empty", connection.get_chat_messages())
        await playlist_checks(mode, connection, songs)
    await check(mode, "getUser", connection.get_user(OWNER if mode != "member" else MEMBER))


async def expect_error(mode, name, coroutine, code):
    try:
        await coroutine
        record(mode, name, False, "no error raised")
    except errors.SonicError as error:
        expected = errors.getExcByCode(code)
        record(mode, name, type(error) is expected, f"{type(error).__name__}: {error}")
    except Exception as error:
        record(mode, name, False, f"{type(error).__name__}: {error}")


async def isolation():
    owner = AsyncConnection(HOST, api_key=OWNER_PASSWORD, port=PORT, server_path=SERVER_PATH)
    member = AsyncConnection(HOST, MEMBER, MEMBER_PASSWORD, port=PORT, server_path=SERVER_PATH)
    try:
        album = (await owner.get_album_list2("newest", size=1))[0]
        songs = (await owner.get_album(album.id)).song
        await owner.star(sids=[songs[0].id])
        await owner.create_playlist(name="owner-private", song_ids=[songs[0].id])
        owner_playlist = next(p for p in await owner.get_playlists() if p.name == "owner-private")
        member_playlists = await member.get_playlists()
        record("member", "member does not list owner playlists", all(p.id != owner_playlist.id for p in member_playlists), str(len(member_playlists)))
        member_starred = await member.get_starred2()
        record("member", "member does not see owner stars", not member_starred.song)
        member_song = await member.get_song(songs[0].id)
        record("member", "member song not starred", member_song.starred is None)
        await expect_error("member", "member getPlaylist owner -> 70", member.get_playlist(owner_playlist.id), 70)
        await expect_error("member", "member deletePlaylist owner -> 70", member.delete_playlist(owner_playlist.id), 70)
        await expect_error("member", "member getPlaylists username=owner -> 50", member.get_playlists(username=OWNER), 50)
        await expect_error("member", "member getUser owner -> 50", member.get_user(OWNER), 50)
        await expect_error("member", "member getUsers -> 50", member.get_users(), 50)
        await expect_error("member", "member startScan -> 50", member.start_scan(), 50)
        await expect_error("member", "member createInternetRadioStation -> 50", member.create_internet_radio_station("https://radio.example/stream", "Radio"), 50)
        await exercise("member", member)
        await owner.unstar(sids=[songs[0].id])
        await owner.delete_playlist(owner_playlist.id)
    finally:
        await owner.cleanup()
        await member.cleanup()


async def failures():
    wrong = AsyncConnection(HOST, OWNER, "not-the-password", port=PORT, server_path=SERVER_PATH)
    bad_key = AsyncConnection(HOST, api_key="not-a-key", port=PORT, server_path=SERVER_PATH)
    try:
        await expect_error("errors", "wrong token -> 40", wrong.ping(), 40)
        await expect_error("errors", "unknown apiKey -> 44", bad_key.ping(), 44)
        good = AsyncConnection(HOST, api_key=OWNER_PASSWORD, port=PORT, server_path=SERVER_PATH)
        await expect_error("errors", "getSong unknown -> 70", good.get_song("00000000-0000-0000-0000-000000000000"), 70)
        await expect_error("errors", "refreshPodcasts refused -> 0", good.refresh_podcasts(), 0)
        await expect_error("errors", "jukeboxControl refused -> 50", good.jukebox_control("status"), 50)
        await good.cleanup()
    finally:
        await wrong.cleanup()
        await bad_key.cleanup()


async def main():
    print(f"py-opensonic {version('py-opensonic')}")
    modes = {
        "apiKey": {"api_key": OWNER_PASSWORD},
        "token": {"username": OWNER, "password": OWNER_PASSWORD},
        "enc": {"username": OWNER, "password": OWNER_PASSWORD, "legacy_auth": True},
        "token-get-noview": {"username": OWNER, "password": OWNER_PASSWORD, "use_get": True, "use_views": False},
    }
    for mode, options in modes.items():
        connection = AsyncConnection(HOST, port=PORT, server_path=SERVER_PATH, **options)
        try:
            await check(mode, "complete run", exercise(mode, connection))
        finally:
            await connection.cleanup()
    await check("member", "complete run", isolation())
    await check("errors", "complete run", failures())
    failed = [r for r in results if not r["ok"]]
    print(json.dumps({"total": len(results), "failed": len(failed)}))
    for r in failed:
        print("FAILED", r)
    sys.exit(1 if failed else 0)


asyncio.run(main())
