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


def test_video_mode_remuxes_to_mp4_with_metadata_and_thumbnail():
    request = parse_request({"url": "https://example.org/x", "mediaMode": "video"})
    options = build_options(request, INBOX, STAGING)

    assert request.media_mode == "video"
    assert request.video_format == "mp4"
    assert options["merge_output_format"] == "mp4"
    assert "bestvideo" in options["format"]
    assert options["writethumbnail"] is True
    assert [step["key"] for step in options["postprocessors"]] == [
        "FFmpegVideoRemuxer",
        "FFmpegMetadata",
        "FFmpegThumbnailsConvertor",
        "EmbedThumbnail",
    ]
    assert options["postprocessors"][0]["preferedformat"] == "mp4"


def test_webm_video_skips_thumbnail_embedding_unsupported_by_ytdlp():
    request = parse_request(
        {"url": "https://example.org/x", "mediaMode": "video", "videoFormat": "webm"}
    )
    options = build_options(request, INBOX, STAGING)

    assert options["merge_output_format"] == "webm"
    assert options["writethumbnail"] is False
    assert [step["key"] for step in options["postprocessors"]] == [
        "FFmpegVideoRemuxer",
        "FFmpegMetadata",
    ]


def test_unknown_media_mode_and_video_format_are_rejected():
    with pytest.raises(PluginError) as bad_mode:
        parse_request({"url": "https://example.org/x", "mediaMode": "gif"})
    assert bad_mode.value.code == "invalid_input"

    with pytest.raises(PluginError) as bad_format:
        parse_request({"url": "https://example.org/x", "videoFormat": "avi"})
    assert bad_format.value.code == "invalid_input"


def test_both_mode_downloads_audio_and_video_and_merges_files(tmp_path, monkeypatch):
    import json
    import yt_dlp
    from sonar_ytdlp.download import run_job

    calls: list[dict] = []

    class FakeYoutubeDL:
        def __init__(self, options: dict) -> None:
            self.options = options

        def __enter__(self) -> "FakeYoutubeDL":
            return self

        def __exit__(self, *args) -> None:
            return None

        def extract_info(self, url: str, download: bool = True) -> dict:
            calls.append(self.options)
            is_video = "merge_output_format" in self.options
            ext = self.options["merge_output_format"] if is_video else "opus"
            return {
                "id": "abc",
                "title": "Clip Song",
                "artist": "Band",
                "duration": 180,
                "requested_downloads": [{"filepath": f"/data/inbox/Clip Song [abc].{ext}"}],
            }

    monkeypatch.setattr(yt_dlp, "YoutubeDL", FakeYoutubeDL)
    job_dir = tmp_path / "job-both"
    job_dir.mkdir()
    (job_dir / "request.json").write_text(
        json.dumps(
            {
                "inboxDir": "/data/inbox",
                "input": {
                    "url": "https://example.org/watch?v=abc",
                    "audioFormat": "opus",
                    "mediaMode": "both",
                    "videoFormat": "mp4",
                },
            }
        ),
        encoding="utf-8",
    )

    run_job(job_dir)

    result = json.loads((job_dir / "result.json").read_text(encoding="utf-8"))
    assert result["ok"] is True
    assert len(calls) == 2
    assert calls[0]["format"] == "bestaudio/best"
    assert calls[1]["merge_output_format"] == "mp4"
    assert result["item"]["files"] == [
        "/data/inbox/Clip Song [abc].opus",
        "/data/inbox/Clip Song [abc].mp4",
    ]
