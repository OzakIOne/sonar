from typing import Any, Mapping

import yt_dlp

from .errors import PluginError
from .metadata import normalized

SOCKET_TIMEOUT_SECONDS = 20


def resolve(payload: Any) -> dict:
    if not isinstance(payload, Mapping):
        raise PluginError("invalid_input", "An info request must be an object")
    url = payload.get("url")
    if not isinstance(url, str) or not url.strip():
        raise PluginError("invalid_input", "An info request needs a url")
    options = {
        "quiet": True,
        "no_warnings": True,
        "noplaylist": not bool(payload.get("playlist")),
        "skip_download": True,
        "socket_timeout": SOCKET_TIMEOUT_SECONDS,
    }
    with yt_dlp.YoutubeDL(options) as downloader:
        result = downloader.extract_info(url.strip(), download=False)
    if not isinstance(result, Mapping):
        raise PluginError("resolve_failed", "yt-dlp returned no metadata")
    return {"item": normalized(result)}
