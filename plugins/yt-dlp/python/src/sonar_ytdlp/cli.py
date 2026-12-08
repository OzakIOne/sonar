import json
import sys
from pathlib import Path
from typing import Any, Callable, Mapping, Optional

from .doctor import doctor
from .download import run_job
from .errors import PluginError
from .files import read_json
from .info import resolve
from .search import search

Handler = Callable[[Any], dict]


def _emit(event: Mapping[str, Any]) -> None:
    sys.stdout.write(f"{json.dumps(event, ensure_ascii=False)}\n")
    sys.stdout.flush()


def _payload() -> Any:
    raw = sys.stdin.read()
    if raw.strip() == "":
        return {}
    try:
        return json.loads(raw)
    except json.JSONDecodeError as error:
        raise PluginError("invalid_input", f"Input is not JSON: {error}") from error


def _fail(code: str, message: str, exit_code: int) -> int:
    _emit({"event": "error", "code": code, "message": message})
    return exit_code


def outcome_of(job_dir: Path) -> dict:
    try:
        result = read_json(job_dir / "result.json")
    except (OSError, ValueError):
        return {"ok": False, "code": "internal", "message": "The job wrote no result"}
    if not isinstance(result, Mapping):
        return {"ok": False, "code": "internal", "message": "The job result is not an object"}
    if result.get("ok") is True:
        return {"ok": True}
    return {
        "ok": False,
        "code": str(result.get("code") or "download_failed"),
        "message": str(result.get("message") or ""),
    }


def _usage() -> PluginError:
    return PluginError(
        "usage",
        "Usage: python -m sonar_ytdlp <info|search|doctor|download> [jobDir]",
    )


COMMANDS: dict[str, Handler] = {
    "info": resolve,
    "search": search,
    "doctor": doctor,
}


def main(argv: Optional[list[str]] = None) -> int:
    arguments = list(sys.argv[1:] if argv is None else argv)
    if not arguments:
        error = _usage()
        return _fail(error.code, error.message, 2)
    command, rest = arguments[0], arguments[1:]
    try:
        if command == "download":
            if not rest:
                raise PluginError("usage", "download needs a job directory")
            job_dir = Path(rest[0])
            run_job(job_dir)
            _emit({"event": "result", "value": outcome_of(job_dir)})
            return 0
        handler = COMMANDS.get(command)
        if handler is None:
            raise PluginError("unknown_command", f"Unknown command: {command}")
        _emit({"event": "result", "value": handler(_payload())})
        return 0
    except PluginError as error:
        return _fail(error.code, error.message, 2)
    except Exception as error:
        return _fail("internal", str(error), 1)
