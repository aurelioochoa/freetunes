"""Sync jobs: progress polling, exclude filter, cancel, history."""
import time

from fastapi.testclient import TestClient

from app.main import create_app
from app.services.afc import reset_mock
from app.services.sync_jobs import reset_jobs

app = create_app()
client = TestClient(app)

BUNDLE = "org.videolan.vlc-ios"


def _wait_done(job_id: str, timeout: float = 5.0) -> dict:
    deadline = time.time() + timeout
    last: dict = {}
    while time.time() < deadline:
        last = client.get(f"/sync/jobs/{job_id}").json()
        if last["status"] in ("done", "error", "cancelled"):
            return last
        time.sleep(0.05)
    raise AssertionError(f"job {job_id} stuck: {last}")


def test_job_runs_with_progress_and_history(tmp_path):
    reset_mock()
    reset_jobs()
    (tmp_path / "a.mp3").write_bytes(b"aaa")
    (tmp_path / "b.mp3").write_bytes(b"bbb")
    body = {"app_bundle_id": BUNDLE, "music_dir": str(tmp_path)}
    started = client.post("/sync/jobs", json=body).json()
    assert started["status"] in ("queued", "running")
    assert started["total"] in (0, 2)  # total fills in once the worker scans
    done = _wait_done(started["id"])
    assert done["status"] == "done"
    assert sorted(done["pushed"]) == ["a.mp3", "b.mp3"]
    assert done["done"] == 2
    hist = client.get("/sync/jobs").json()
    assert any(j["id"] == started["id"] for j in hist)


def test_job_respects_exclude(tmp_path):
    reset_mock()
    reset_jobs()
    (tmp_path / "keep.mp3").write_bytes(b"keep")
    (tmp_path / "skipme.mp3").write_bytes(b"skip")
    body = {"app_bundle_id": BUNDLE, "music_dir": str(tmp_path),
            "exclude": ["skipme.mp3"]}
    done = _wait_done(client.post("/sync/jobs", json=body).json()["id"])
    assert done["pushed"] == ["keep.mp3"]
    # Excluded file is neither pushed nor counted as work.
    assert done["total"] == 1


def test_sync_run_respects_exclude(tmp_path):
    reset_mock()
    (tmp_path / "x.mp3").write_bytes(b"x")
    (tmp_path / "y.mp3").write_bytes(b"y")
    body = {"app_bundle_id": BUNDLE, "music_dir": str(tmp_path),
            "exclude": ["y.mp3"]}
    run = client.post("/sync/run", json=body).json()
    assert run["pushed"] == ["x.mp3"]


def test_bookplayer_preview_run_and_jobs_include_audio(tmp_path):
    bundle = "com.tortugapower.BookPlayer"
    (tmp_path / "story.m4b").write_bytes(b"audiobook")
    (tmp_path / "chapter.mp3").write_bytes(b"chapter")
    (tmp_path / "ebook.epub").write_bytes(b"ebook")
    body = {"app_bundle_id": bundle, "music_dir": str(tmp_path)}
    reset_mock()
    preview = client.post("/sync/preview", json=body)
    assert preview.status_code == 200
    assert sorted(item["filename"] for item in preview.json()["to_push"]) == [
        "chapter.mp3", "story.m4b"]
    run = client.post("/sync/run", json=body)
    assert run.status_code == 200
    assert sorted(run.json()["pushed"]) == ["chapter.mp3", "story.m4b"]
    reset_mock()
    reset_jobs()
    started = client.post("/sync/jobs", json=body)
    assert started.status_code == 200
    done = _wait_done(started.json()["id"])
    assert done["status"] == "done"
    assert sorted(done["pushed"]) == ["chapter.mp3", "story.m4b"]
    assert done["total"] == 2


def test_cancel_unknown_job_404():
    reset_mock()
    reset_jobs()
    assert client.post("/sync/jobs/nope/cancel").status_code == 404
    assert client.get("/sync/jobs/nope").status_code == 404
