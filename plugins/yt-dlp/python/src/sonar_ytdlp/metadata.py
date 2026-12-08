from typing import Any, Mapping, Optional


def _text(value: Any) -> Optional[str]:
    if not isinstance(value, str):
        return None
    trimmed = value.strip()
    return trimmed or None


def _first(value: Mapping[str, Any], *keys: str) -> Optional[str]:
    for key in keys:
        candidate = _text(value.get(key))
        if candidate is not None:
            return candidate
    return None


def _duration_ms(value: Any) -> int:
    if isinstance(value, (int, float)) and value > 0:
        return int(round(value * 1000))
    return 0


def normalized(info: Mapping[str, Any]) -> dict:
    return {
        "id": _text(info.get("id")) or "",
        "title": _text(info.get("title")) or "Unknown title",
        "artist": _first(info, "artist", "artists", "creator", "uploader", "channel")
        or "Unknown artist",
        "album": _first(info, "album", "playlist_title"),
        "durationMs": _duration_ms(info.get("duration")),
        "uploadDate": _text(info.get("upload_date")),
        "isLive": bool(info.get("is_live")),
        "webpageUrl": _first(info, "webpage_url", "original_url", "url"),
        "thumbnailUrl": _text(info.get("thumbnail")),
        "extractor": _first(info, "extractor_key", "extractor", "ie_key"),
    }


def file_paths(info: Mapping[str, Any]) -> list[str]:
    paths: list[str] = []
    entries = info.get("entries")
    candidates: list[Mapping[str, Any]] = (
        [entry for entry in entries if isinstance(entry, Mapping)]
        if isinstance(entries, list)
        else [info]
    )
    for entry in candidates:
        downloads = entry.get("requested_downloads")
        if isinstance(downloads, list):
            for download in downloads:
                if not isinstance(download, Mapping):
                    continue
                path = _text(download.get("filepath"))
                if path is not None:
                    paths.append(path)
            continue
        path = _text(entry.get("_filename"))
        if path is not None:
            paths.append(path)
    return paths


def summary(info: Mapping[str, Any]) -> dict:
    return {**normalized(info), "files": file_paths(info)}
