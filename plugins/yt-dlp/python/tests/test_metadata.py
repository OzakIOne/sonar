from sonar_ytdlp.metadata import file_paths, normalized, summary


def test_artist_falls_back_to_the_uploader():
    item = normalized({"id": "abc", "title": "Song", "uploader": "Channel"})
    assert item["artist"] == "Channel"
    assert item["album"] is None


def test_explicit_artist_and_album_win():
    item = normalized({"id": "abc", "title": "Song", "artist": "Band", "album": "Record"})
    assert item["artist"] == "Band"
    assert item["album"] == "Record"


def test_playlist_title_becomes_the_album():
    item = normalized({"id": "abc", "title": "Song", "playlist_title": "Mixtape"})
    assert item["album"] == "Mixtape"


def test_duration_converts_to_milliseconds():
    assert normalized({"id": "abc", "duration": 213.4})["durationMs"] == 213400
    assert normalized({"id": "abc"})["durationMs"] == 0


def test_missing_title_gets_a_placeholder():
    assert normalized({"id": "abc"})["title"] == "Unknown title"


def test_file_paths_read_the_post_processed_file_per_download():
    info = {
        "id": "abc",
        "requested_downloads": [{"filepath": "/data/inbox/Song [abc].m4a"}],
    }
    assert file_paths(info) == ["/data/inbox/Song [abc].m4a"]


def test_file_paths_walk_playlist_entries():
    info = {
        "id": "playlist",
        "entries": [
            {"id": "one", "requested_downloads": [{"filepath": "/data/inbox/One.opus"}]},
            {"id": "two", "requested_downloads": [{"filepath": "/data/inbox/Two.opus"}]},
        ],
    }
    assert file_paths(info) == ["/data/inbox/One.opus", "/data/inbox/Two.opus"]


def test_flat_search_entries_expose_their_watch_url_and_extractor():
    item = normalized(
        {
            "id": "a5uQMwRMHcs",
            "url": "https://www.youtube.com/watch?v=a5uQMwRMHcs",
            "ie_key": "Youtube",
        }
    )
    assert item["webpageUrl"] == "https://www.youtube.com/watch?v=a5uQMwRMHcs"
    assert item["extractor"] == "Youtube"


def test_summary_carries_the_downloaded_files():
    info = {"id": "abc", "title": "Song", "requested_downloads": [{"filepath": "/x.m4a"}]}
    assert summary(info)["files"] == ["/x.m4a"]
