from dataclasses import dataclass
from pathlib import Path
from typing import Any, Callable, Mapping, Optional

from .errors import PluginError

AUDIO_FORMATS = ("best", "flac", "m4a", "mp3", "opus", "ogg", "wav")
MEDIA_MODES = ("audio", "video", "both")
VIDEO_FORMATS = ("mp4", "webm", "mkv")
THUMBNAIL_VIDEO_FORMATS = ("mp4", "mkv")
DEFAULT_AUDIO_FORMAT = "best"
DEFAULT_MEDIA_MODE = "audio"
DEFAULT_VIDEO_FORMAT = "mp4"
DEFAULT_RETRIES = 3
MAX_RETRIES = 10
SOCKET_TIMEOUT_SECONDS = 60
Listener = Callable[[Mapping[str, Any]], None]


@dataclass(frozen=True)
class DownloadRequest:
    url: str
    audio_format: str
    playlist: bool
    embed_metadata: bool
    embed_thumbnail: bool
    cookie_file: Optional[str]
    proxy: Optional[str]
    retries: int
    media_mode: str = DEFAULT_MEDIA_MODE
    video_format: str = DEFAULT_VIDEO_FORMAT


def _text(value: Any) -> Optional[str]:
    if not isinstance(value, str):
        return None
    trimmed = value.strip()
    return trimmed or None


def _flag(payload: Mapping[str, Any], key: str, fallback: bool) -> bool:
    value = payload.get(key)
    return value if isinstance(value, bool) else fallback


def _retries(payload: Mapping[str, Any]) -> int:
    value = payload.get("retries")
    if isinstance(value, bool) or not isinstance(value, int):
        return DEFAULT_RETRIES
    return max(0, min(value, MAX_RETRIES))


def parse_request(payload: Any) -> DownloadRequest:
    if not isinstance(payload, Mapping):
        raise PluginError("invalid_input", "The download request must be an object")
    url = _text(payload.get("url"))
    if url is None:
        raise PluginError("invalid_input", "A download request needs a url")
    audio_format = _text(payload.get("audioFormat")) or DEFAULT_AUDIO_FORMAT
    if audio_format not in AUDIO_FORMATS:
        raise PluginError(
            "invalid_input",
            f"audioFormat must be one of {', '.join(AUDIO_FORMATS)}",
        )
    media_mode = _text(payload.get("mediaMode")) or DEFAULT_MEDIA_MODE
    if media_mode not in MEDIA_MODES:
        raise PluginError(
            "invalid_input",
            f"mediaMode must be one of {', '.join(MEDIA_MODES)}",
        )
    video_format = _text(payload.get("videoFormat")) or DEFAULT_VIDEO_FORMAT
    if video_format not in VIDEO_FORMATS:
        raise PluginError(
            "invalid_input",
            f"videoFormat must be one of {', '.join(VIDEO_FORMATS)}",
        )
    return DownloadRequest(
        url=url,
        audio_format=audio_format,
        media_mode=media_mode,
        video_format=video_format,
        playlist=_flag(payload, "playlist", False),
        embed_metadata=_flag(payload, "embedMetadata", True),
        embed_thumbnail=_flag(payload, "embedThumbnail", True),
        cookie_file=_text(payload.get("cookieFile")),
        proxy=_text(payload.get("proxy")),
        retries=_retries(payload),
    )


def output_template() -> str:
    return "%(title)s [%(id)s].%(ext)s"


def ytdlp_codec(audio_format: str) -> str:
    # yt-dlp's FFmpegExtractAudio registers the vorbis encoder, not the ogg container.
    return "vorbis" if audio_format == "ogg" else audio_format


def video_format_selector(video_format: str) -> str:
    if video_format == "mp4":
        return "bestvideo[ext=mp4]+bestaudio[ext=m4a]/bestvideo+bestaudio/best"
    if video_format == "webm":
        return "bestvideo[ext=webm]+bestaudio[ext=webm]/bestvideo+bestaudio/best"
    return "bestvideo+bestaudio/best"


def _resolve_target(request: DownloadRequest, target: Optional[str]) -> str:
    if target is not None:
        return target
    return "video" if request.media_mode == "video" else "audio"


def _can_embed_thumbnail(request: DownloadRequest, target: str) -> bool:
    if not request.embed_thumbnail:
        return False
    if target == "video":
        return request.video_format in THUMBNAIL_VIDEO_FORMATS
    return True


def postprocessors(request: DownloadRequest, target: Optional[str] = None) -> list[dict]:
    resolved = _resolve_target(request, target)
    if resolved == "video":
        steps: list[dict] = [
            {
                "key": "FFmpegVideoRemuxer",
                "preferedformat": request.video_format,
            }
        ]
    else:
        steps = [
            {
                "key": "FFmpegExtractAudio",
                "preferredcodec": ytdlp_codec(request.audio_format),
                "preferredquality": "0",
            }
        ]
    if request.embed_metadata:
        steps.append({"key": "FFmpegMetadata", "add_metadata": True})
    if _can_embed_thumbnail(request, resolved):
        steps.append({"key": "FFmpegThumbnailsConvertor", "format": "jpg"})
        steps.append({"key": "EmbedThumbnail"})
    return steps


class _QuietLogger:
    def __init__(self, listener: Listener) -> None:
        self._listener = listener

    def debug(self, message: str) -> None:
        return None

    def info(self, message: str) -> None:
        return None

    def warning(self, message: str) -> None:
        self._listener({"status": "warning", "message": message})

    def error(self, message: str) -> None:
        self._listener({"status": "error", "message": message})


def build_options(
    request: DownloadRequest,
    inbox: Path,
    staging: Path,
    listener: Optional[Listener] = None,
    target: Optional[str] = None,
) -> dict:
    resolved = _resolve_target(request, target)
    embed_thumb = _can_embed_thumbnail(request, resolved)
    options: dict = {
        "format": (
            video_format_selector(request.video_format)
            if resolved == "video"
            else "bestaudio/best"
        ),
        "outtmpl": {"default": output_template()},
        "paths": {"home": str(inbox), "temp": str(staging)},
        "noplaylist": not request.playlist,
        "ignoreerrors": "only_download" if request.playlist else False,
        "retries": request.retries,
        "socket_timeout": SOCKET_TIMEOUT_SECONDS,
        "quiet": True,
        "no_warnings": True,
        "noprogress": True,
        "writethumbnail": embed_thumb,
        "postprocessors": postprocessors(request, resolved),
    }
    if resolved == "video":
        options["merge_output_format"] = request.video_format
    if request.cookie_file is not None:
        options["cookiefile"] = request.cookie_file
    if request.proxy is not None:
        options["proxy"] = request.proxy
    if listener is not None:
        options["progress_hooks"] = [listener]
        options["postprocessor_hooks"] = [listener]
        options["logger"] = _QuietLogger(listener)
    return options
