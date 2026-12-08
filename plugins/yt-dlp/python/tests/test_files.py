import json
from pathlib import Path

from sonar_ytdlp.files import read_json, write_json_atomic


def test_write_then_read_round_trips(tmp_path: Path):
    target = tmp_path / "nested" / "result.json"
    write_json_atomic(target, {"ok": True, "items": [1, 2]})
    assert read_json(target) == {"ok": True, "items": [1, 2]}


def test_write_replaces_a_previous_value_without_leaving_temporaries(tmp_path: Path):
    target = tmp_path / "progress.json"
    write_json_atomic(target, {"percent": 10})
    write_json_atomic(target, {"percent": 90})
    assert json.loads(target.read_text(encoding="utf-8")) == {"percent": 90}
    assert sorted(path.name for path in tmp_path.iterdir()) == ["progress.json"]
