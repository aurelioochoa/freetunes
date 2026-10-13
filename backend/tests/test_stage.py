"""POST /tools/stage: drag-drop files into a library folder."""
import os

from fastapi.testclient import TestClient

from app.main import create_app

app = create_app()
client = TestClient(app)


def test_stage_writes_into_dest_dir(tmp_path):
    dest = tmp_path / "lib"
    res = client.post(
        f"/tools/stage?dest_dir={dest}",
        files=[("files", ("song.mp3", b"data-bytes", "audio/mpeg")),
               ("files", ("book.epub", b"epub-bytes", "application/epub+zip"))],
    )
    assert res.status_code == 200, res.text
    body = res.json()
    assert body["ok"] is True
    names = sorted(s["filename"] for s in body["staged"])
    assert names == ["book.epub", "song.mp3"]
    assert (dest / "song.mp3").read_bytes() == b"data-bytes"


def test_stage_sanitizes_traversal_names(tmp_path):
    dest = tmp_path / "lib"
    res = client.post(
        f"/tools/stage?dest_dir={dest}",
        files=[("files", ("../../evil.mp3", b"x", "audio/mpeg"))],
    )
    assert res.status_code == 200
    staged = res.json()["staged"]
    assert staged[0]["filename"] == "evil.mp3"
    assert os.path.dirname(staged[0]["path"]) == str(dest)
    assert not (tmp_path.parent / "evil.mp3").exists()


def test_stage_rejects_relative_dest():
    res = client.post("/tools/stage?dest_dir=relative/path",
                      files=[("files", ("a.mp3", b"x", "audio/mpeg"))])
    assert res.status_code == 400
