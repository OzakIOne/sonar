from pathlib import Path

import pytest

from sonar_ytdlp.errors import PluginError
from sonar_ytdlp.options import build_options, parse_request, postprocessors

INBOX = Path("/data/inbox")
STAGING = Path("/data/jobs/one/staging")


def options_for(payload: dict) -> dict:
    return build_options(parse_request(payload), INBOX, STAGING)


def test_defaults_keep_the_source_codec_and_tag_the_file():
    request = parse_request({"url": "https://example.org/watch?v=abc"})
    options = build_options(request, INBOX, STAGING)

    assert request.audio_format == "best"
    assert options["format"] == "bestaudio/best"
    assert options["noplaylist"] is True
    assert [step["key"] for step in options["postprocessors"]] == [
        "FFmpegExtractAudio",
        "FFmpegMetadata",
        "FFmpegThumbnailsConvertor",
        "EmbedThumbnail",
    ]


def test_playlist_request_keeps_the_playlist():
    request = parse_request({"url": "https://example.org/playlist", "playlist": True})
    assert build_options(request, INBOX, STAGING)["noplaylist"] is False


def test_requested_codec_becomes_the_extract_audio_target():
    request = parse_request({"url": "https://example.org/x", "audioFormat": "flac"})
    assert postprocessors(request)[0]["preferredcodec"] == "flac"


def test_thumbnail_is_converted_before_it_is_embedded():
    request = parse_request({"url": "https://example.org/x"})
    keys = [step["key"] for step in postprocessors(request)]
    assert keys.index("FFmpegThumbnailsConvertor") < keys.index("EmbedThumbnail")


def test_metadata_and_thumbnails_can_be_turned_off():
    request = parse_request(
        {"url": "https://example.org/x", "embedMetadata": False, "embedThumbnail": False}
    )
    assert [step["key"] for step in postprocessors(request)] == ["FFmpegExtractAudio"]


def test_downloads_are_staged_outside_the_inbox():
    options = options_for({"url": "https://example.org/x"})
    assert options["paths"] == {"home": str(INBOX), "temp": str(STAGING)}
    assert options["outtmpl"]["default"] == "%(title)s [%(id)s].%(ext)s"


def test_ogg_is_requested_as_the_vorbis_encoder():
    request = parse_request({"url": "https://example.org/x", "audioFormat": "ogg"})
    assert postprocessors(request)[0]["preferredcodec"] == "vorbis"


def test_ogg_codec_exists_in_the_locked_ytdlp(tmp_path):
    from yt_dlp.postprocessor.ffmpeg import FFmpegExtractAudioPP

    assert postprocessors(parse_request({"url": "https://example.org/x", "audioFormat": "ogg"}))[
        0
    ]["preferredcodec"] in FFmpegExtractAudioPP.SUPPORTED_EXTS


def test_a_playlist_survives_an_unavailable_entry():
    options = options_for({"url": "https://example.org/playlist", "playlist": True})
    assert options["ignoreerrors"] == "only_download"


def test_a_single_track_still_fails_loudly():
    assert options_for({"url": "https://example.org/x"})["ignoreerrors"] is False


def test_a_stalled_connection_is_bounded_by_a_socket_timeout():
    assert options_for({"url": "https://example.org/x"})["socket_timeout"] > 0


def test_unknown_audio_format_is_rejected():
    with pytest.raises(PluginError) as failure:
        parse_request({"url": "https://example.org/x", "audioFormat": "alac"})
    assert failure.value.code == "invalid_input"


def test_missing_url_is_rejected():
    with pytest.raises(PluginError) as failure:
        parse_request({"audioFormat": "mp3"})
    assert failure.value.code == "invalid_input"


def test_retries_are_bounded_and_ignored_when_not_an_integer():
    assert parse_request({"url": "https://example.org/x", "retries": 99}).retries == 10
    assert parse_request({"url": "https://example.org/x", "retries": -3}).retries == 0
    assert parse_request({"url": "https://example.org/x", "retries": "7"}).retries == 3
