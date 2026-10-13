"""Distribution: Docker, PWA icons, install docs, single-port serving."""
import os

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
PUBLIC = os.path.join(ROOT, "frontend", "public")


def test_dockerfile_exists_and_builds_ui_then_api():
    with open(os.path.join(ROOT, "Dockerfile")) as f:
        body = f.read()
    assert "FROM node" in body and "pnpm build" in body
    assert "uvicorn" in body and "frontend/dist" in body
    assert "usbmuxd" in body


def test_pwa_icons_installable():
    for name in ("icon-192.png", "icon-512.png", "apple-touch-icon.png"):
        p = os.path.join(PUBLIC, name)
        assert os.path.isfile(p), f"missing {name}"
        assert os.path.getsize(p) > 1000
    with open(os.path.join(PUBLIC, "manifest.webmanifest")) as f:
        manifest = f.read()
    assert "icon-192.png" in manifest and "icon-512.png" in manifest
    assert "maskable" in manifest
    with open(os.path.join(ROOT, "frontend", "index.html")) as f:
        html = f.read()
    assert "apple-touch-icon.png" in html


def test_install_docs():
    with open(os.path.join(ROOT, "docs", "INSTALL.md")) as f:
        docs = f.read()
    assert "docker build -t freetunes" in docs
    assert "usbmuxd" in docs and "PWA" in docs


def test_backend_serves_frontend_dist_when_built():
    from fastapi.testclient import TestClient

    from app.main import _frontend_dist_dir, create_app

    dist = _frontend_dist_dir()
    assert dist is not None and os.path.isfile(os.path.join(dist, "index.html"))
    client = TestClient(create_app())
    assert client.get("/health").status_code == 200
    res = client.get("/")
    assert res.status_code == 200 and "freetunes" in res.text.lower()
