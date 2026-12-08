import io
import json
from pathlib import Path

from sonar_ytdlp.cli import main, outcome_of


def events(capsys) -> list[dict]:
    captured = capsys.readouterr()
    return [json.loads(line) for line in captured.out.splitlines() if line.strip()]


def test_unknown_command_reports_a_usage_error(capsys):
    assert main(["rip"]) == 2
    assert events(capsys)[0]["code"] == "unknown_command"


def test_missing_command_prints_the_usage(capsys):
    assert main([]) == 2
    assert events(capsys)[0]["code"] == "usage"


def test_invalid_json_input_is_reported(monkeypatch, capsys):
    monkeypatch.setattr("sys.stdin", io.StringIO("not json"))
    assert main(["search"]) == 2
    assert events(capsys)[0]["code"] == "invalid_input"


def test_a_finished_job_reports_success(tmp_path: Path):
    (tmp_path / "result.json").write_text(
        json.dumps({"ok": True, "startedAt": "s", "finishedAt": "f", "item": {"files": []}}),
        encoding="utf-8",
    )
    assert outcome_of(tmp_path) == {"ok": True}


def test_a_failed_job_reports_its_code(tmp_path: Path):
    (tmp_path / "result.json").write_text(
        json.dumps(
            {"ok": False, "startedAt": "s", "finishedAt": "f", "code": "download_failed", "message": "HTTP 404"}
        ),
        encoding="utf-8",
    )
    outcome = outcome_of(tmp_path)
    assert outcome["ok"] is False
    assert outcome["code"] == "download_failed"
    assert outcome["message"] == "HTTP 404"


def test_a_job_without_result_is_an_internal_failure(tmp_path: Path):
    assert outcome_of(tmp_path)["code"] == "internal"
