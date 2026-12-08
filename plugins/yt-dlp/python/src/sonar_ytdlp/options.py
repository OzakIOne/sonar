from dataclasses import dataclass
from pathlib import Path
from typing import Any, Callable, Mapping, Optional

from .errors import PluginError

AUDIO_FORMATS = ("best", "flac", "m4a", "mp3", "opus", "ogg", "wav")
DEFAULT_AUDIO_FORMAT = "best"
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
    return DownloadRequest(
        url=url,
        audio_format=audio_format,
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


def postprocessors(request: DownloadRequest) -> list[dict]:
    steps: list[dict] = [
        {
            "key": "FFmpegExtractAudio",
            "preferredcodec": ytdlp_codec(request.audio_format),
            "preferredquality": "0",
        }
    ]
    if request.embed_metadata:
        steps.append({"key": "FFmpegMetadata", "add_metadata": True})
    if request.embed_thumbnail:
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
) -> dict:
    options: dict = {
        "format": "bestaudio/best",
        "outtmpl": {"default": output_template()},
        "paths": {"home": str(inbox), "temp": str(staging)},
        "noplaylist": not request.playlist,
        "ignoreerrors": "only_download" if request.playlist else False,
        "retries": request.retries,
        "socket_timeout": SOCKET_TIMEOUT_SECONDS,
        "quiet": True,
        "no_warnings": True,
        "noprogress": True,
        "writethumbnail": request.embed_thumbnail,
        "postprocessors": postprocessors(request),
    }
    if request.cookie_file is not None:
        options["cookiefile"] = request.cookie_file
    if request.proxy is not None:
        options["proxy"] = request.proxy
    if listener is not None:
        options["progress_hooks"] = [listener]
        options["postprocessor_hooks"] = [listener]
        options["logger"] = _QuietLogger(listener)
    return options
