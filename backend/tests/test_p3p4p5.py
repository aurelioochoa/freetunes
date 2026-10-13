"""P3 OPDS + P4 chapters + P5 backup polish wiring."""
import os

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
SRC = os.path.join(ROOT, "frontend", "src")


def _read(*parts: str) -> str:
    with open(os.path.join(SRC, *parts)) as f:
        return f.read()


def test_opds_panel_wired():
    assert os.path.isfile(os.path.join(SRC, "components", "LibraryExtras.tsx"))
    app = _read("App.tsx")
    assert "OpdsPanel" in app and "AudiobookPanel" in app
    extras = _read("components", "LibraryExtras.tsx")
    assert "Copy OPDS URL" in extras
    assert "/library/opds" in _read("api.ts")
    with open(os.path.join(ROOT, "backend", "app", "routers", "library.py")) as f:
        router = f.read()
    assert '"/opds"' in router and '"/content"' in router


def test_audiobook_chapters_wired():
    extras = _read("components", "LibraryExtras.tsx")
    assert "Audiobook chapters" in extras or "Chapters" in extras
    assert "libraryAudiobooks" in _read("api.ts")
    with open(os.path.join(ROOT, "backend", "app", "routers", "library.py")) as f:
        router = f.read()
    assert '"/audiobooks"' in router and '"/audiobooks/chapters"' in router


def test_backup_polish_wired():
    view = _read("components", "BackupView.tsx")
    assert "Copy path" in view
    assert "Weekly rhythm" in view
    assert "Remind me later" in view
    assert "freetunes-backup-snooze" in view
