"""P3 OPDS + P4 audiobook chapters."""
import xml.etree.ElementTree as ET

from fastapi.testclient import TestClient

from app.main import create_app
from app.services.library_extras import opds_feed, scan_audiobooks
from app.services.sync_plan import scan_books

app = create_app()
client = TestClient(app)


def test_scan_audiobooks_lists_m4b_and_mp3(tmp_path):
    (tmp_path / "tale.m4b").write_bytes(b"fake-audiobook-bytes")
    (tmp_path / "note.txt").write_bytes(b"not audio")
    books = scan_audiobooks(str(tmp_path))
    assert [b.filename for b in books] == ["tale.m4b"]
    assert books[0].duration_s >= 0
    assert books[0].chapters == []


def test_scan_audiobooks_missing_dir_is_empty(tmp_path):
    assert scan_audiobooks(str(tmp_path / "nope")) == []


def test_audiobooks_endpoint_and_chapters(tmp_path):
    (tmp_path / "a.m4b").write_bytes(b"aaa")
    res = client.get("/library/audiobooks", params={"path": str(tmp_path)})
    assert res.status_code == 200, res.text
    body = res.json()
    assert len(body) == 1 and body[0]["filename"] == "a.m4b"
    assert "duration_s" in body[0] and "chapters" in body[0]
    chap = client.get("/library/audiobooks/chapters",
                      params={"path": str(tmp_path / "a.m4b")}).json()
    assert chap["filename"] == "a.m4b" and chap["chapters"] == []
    assert client.get("/library/audiobooks/chapters",
                      params={"path": str(tmp_path / "missing.m4b")}).status_code == 404


def test_opds_feed_is_valid_atom(tmp_path):
    (tmp_path / "s.epub").write_bytes(b"epub-bytes")
    books = scan_books(str(tmp_path))
    xml = opds_feed(books)
    root = ET.fromstring(xml)
    assert root.tag.endswith("feed")
    ns = {"a": "http://www.w3.org/2005/Atom"}
    entries = root.findall("a:entry", ns)
    assert len(entries) == 1
    assert entries[0].find("a:title", ns) is not None


def test_opds_endpoint_and_content(tmp_path):
    (tmp_path / "b.epub").write_bytes(b"hello-epub")
    res = client.get("/library/opds", params={"path": str(tmp_path)})
    assert res.status_code == 200, res.text
    assert "application/atom+xml" in res.headers["content-type"]
    assert "b.epub" in res.text and "/library/content?path=" in res.text
    dl = client.get("/library/content", params={"path": str(tmp_path / "b.epub")})
    assert dl.status_code == 200 and dl.content == b"hello-epub"
    assert client.get("/library/content",
                      params={"path": str(tmp_path / "missing.epub")}).status_code == 404
    assert client.get("/library/content",
                      params={"path": "relative/path.epub"}).status_code == 404


def test_opds_empty_library_still_valid(tmp_path):
    res = client.get("/library/opds", params={"path": str(tmp_path)})
    assert res.status_code == 200
    ET.fromstring(res.text)
