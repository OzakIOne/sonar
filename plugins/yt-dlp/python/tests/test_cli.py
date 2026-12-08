import io
import json

from sonar_ytdlp.cli import main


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
