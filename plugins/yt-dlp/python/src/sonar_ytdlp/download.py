import shutil
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Mapping, Optional

import yt_dlp

from .errors import PluginError
from .files import read_json, write_json_atomic
from .metadata import summary
from .options import build_options, parse_request

PROGRESS_INTERVAL_SECONDS = 0.5


def _now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def _optional_number(value: Any) -> Optional[float]:
    return value if isinstance(value, (int, float)) and not isinstance(value, bool) else None


def _optional_text(value: Any) -> Optional[str]:
    return value if isinstance(value, str) and value.strip() else None


def _progress(event: Mapping[str, Any]) -> dict:
    info = event.get("info_dict")
    info = info if isinstance(info, Mapping) else {}
    total = event.get("total_bytes")
    if not isinstance(total, (int, float)) or isinstance(total, bool):
        total = event.get("total_bytes_estimate")
    return {
        "status": _optional_text(event.get("status")),
        "downloadedBytes": _optional_number(event.get("downloaded_bytes")),
        "totalBytes": _optional_number(total),
        "speed": _optional_number(event.get("speed")),
        "etaSeconds": _optional_number(event.get("eta")),
        "filename": _optional_text(event.get("filename")) or _optional_text(info.get("filepath")),
        "postprocessor": _optional_text(event.get("postprocessor")),
        "message": _optional_text(event.get("message")),
        "updatedAt": _now(),
    }


def _failure(started_at: str, code: str, message: str) -> dict:
    return {
        "ok": False,
        "startedAt": started_at,
        "finishedAt": _now(),
        "code": code,
        "message": message,
    }


def _targets(media_mode: str) -> tuple[str, ...]:
    if media_mode == "both":
        return ("audio", "video")
    if media_mode == "video":
        return ("video",)
    return ("audio",)


def _merge_summaries(summaries: list[dict]) -> dict:
    primary = dict(summaries[0])
    files: list[str] = []
    seen: set[str] = set()
    for item in summaries:
        for path in item.get("files", []):
            if path not in seen:
                seen.add(path)
                files.append(path)
    primary["files"] = files
    return primary


def run_job(job_dir: Path) -> None:
    progress_path = job_dir / "progress.json"
    result_path = job_dir / "result.json"
    started_at = _now()
    last_write = 0.0

    def listener(event: Mapping[str, Any]) -> None:
        nonlocal last_write
        now = time.monotonic()
        if event.get("status") == "downloading" and now - last_write < PROGRESS_INTERVAL_SECONDS:
            return
        last_write = now
        write_json_atomic(progress_path, _progress(event))

    try:
        request = read_json(job_dir / "request.json")
        if not isinstance(request, Mapping):
            raise PluginError("invalid_input", "The job request must be an object")
        inbox = request.get("inboxDir")
        if not isinstance(inbox, str) or not inbox.strip():
            raise PluginError("invalid_input", "The job request needs an inboxDir")
        spec = parse_request(request.get("input"))
        staging = job_dir / "staging"
        staging.mkdir(parents=True, exist_ok=True)
        summaries: list[dict] = []
        targets = _targets(spec.media_mode)
        for target in targets:
            target_staging = staging / target if len(targets) > 1 else staging
            target_staging.mkdir(parents=True, exist_ok=True)
            options = build_options(spec, Path(inbox), target_staging, listener, target=target)
            with yt_dlp.YoutubeDL(options) as downloader:
                info = downloader.extract_info(spec.url, download=True)
            summaries.append(summary(info))
        write_json_atomic(
            result_path,
            {
                "ok": True,
                "startedAt": started_at,
                "finishedAt": _now(),
                "item": _merge_summaries(summaries),
            },
        )
    except PluginError as error:
        write_json_atomic(result_path, _failure(started_at, error.code, error.message))
    except Exception as error:
        write_json_atomic(result_path, _failure(started_at, "download_failed", str(error)))
    finally:
        shutil.rmtree(job_dir / "staging", ignore_errors=True)
