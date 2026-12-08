from typing import Any, Mapping

import yt_dlp

from .errors import PluginError
from .metadata import normalized

MAX_LIMIT = 50
DEFAULT_LIMIT = 10
TIMEOUT_SECONDS = 20


def _query(payload: Any) -> tuple[str, int]:
    if not isinstance(payload, Mapping):
        raise PluginError("invalid_input", "A search request must be an object")
    query = payload.get("query")
    if not isinstance(query, str) or not query.strip():
        raise PluginError("invalid_input", "A search request needs a query")
    limit = payload.get("limit")
    if isinstance(limit, bool) or not isinstance(limit, int):
        limit = DEFAULT_LIMIT
    return query.strip(), max(1, min(limit, MAX_LIMIT))


def search(payload: Any) -> dict:
    query, limit = _query(payload)
    options = {
        "extract_flat": "in_playlist",
        "noplaylist": True,
        "quiet": True,
        "no_warnings": True,
        "socket_timeout": TIMEOUT_SECONDS,
        "skip_download": True,
    }
    with yt_dlp.YoutubeDL(options) as downloader:
        result = downloader.extract_info(f"ytsearch{limit}:{query}", download=False)
    entries = result.get("entries") if isinstance(result, Mapping) else None
    items = [normalized(entry) for entry in entries or [] if isinstance(entry, Mapping)]
    return {"query": query, "items": items}
