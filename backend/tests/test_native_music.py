"""Native Music-app target (jailbroken iOS 6 via SSH + Gremlin).

Everything runs against fakes: no phone, no network, no ssh.
"""
import hashlib
import os
import sqlite3
import time

import pytest
from fastapi.testclient import TestClient

from app.main import create_app
from app.models import Track
from app.services import native_music as nm
from app.services.native_music import (
    GIMPORT,
    NATIVE_MUSIC_ID,
    NativeError,
    NativeMusic,
    reset_native_mock,
    stage_name,
    track_key,
)
from app.services.sync_jobs import reset_jobs

client = TestClient(create_app())


class FakeTransport:
    """Records every command; `handlers` maps a substring to (rc, output)."""

    def __init__(self, handlers=None, library=None):
        self.handlers = handlers or {}
        self.calls: list[tuple] = []
        self.library = library  # path of a sqlite file served for MediaLibrary
        self.closed = False

    def exec(self, command, timeout=60):
        self.calls.append(("exec", command))
        for key, res in self.handlers.items():
            if key in command:
                return res
        return 0, ""

    def put(self, local, remote):
        self.calls.append(("put", os.path.basename(local), remote))

    def get(self, remote, local):
        self.calls.append(("get", remote))
        if self.library and remote.endswith("MediaLibrary.sqlitedb"):
            with open(self.library, "rb") as s, open(local, "wb") as d:
                d.write(s.read())
            return
        raise FileNotFoundError(remote)

    def close(self):
        self.closed = True


def _library(path, rows):
    con = sqlite3.connect(path)
    con.executescript(
        "CREATE TABLE item (item_pid INTEGER PRIMARY KEY, media_type INTEGER, album_pid INTEGER);"
        "CREATE TABLE item_extra (item_pid INTEGER PRIMARY KEY, title TEXT);"
        "CREATE TABLE album (album_pid INTEGER PRIMARY KEY, album TEXT);")
    for i, (title, album, mtype) in enumerate(rows, 1):
        con.execute("INSERT INTO album VALUES (?, ?)", (i, album))
        con.execute("INSERT INTO item VALUES (?, ?, ?)", (i, mtype, i))
        con.execute("INSERT INTO item_extra VALUES (?, ?)", (i, title))
    con.commit()
    con.close()


def _track(name, title, album, sha="x"):
    return Track(path="/tmp/" + name, filename=name, title=title, album=album, sha256=sha)


# -- pure helpers ---------------------------------------------------------

def test_track_key_ignores_case_width_and_padding():
    assert track_key("  Gypsy Wind ", "Make Up City") == track_key("gypsy wind", "MAKE UP CITY")
    assert track_key("ＡＢＣ", "") == track_key("abc", "")


def test_stage_name_is_ascii_and_shell_safe():
    assert stage_name("03 - 心・奥 KOKORO-CK.m4a") == "03_-_KOKORO-CK.m4a"
    assert stage_name("$(rm -rf).MP3") == "rm_-rf.mp3"
    assert stage_name("心.m4a") == "track.m4a"
    assert "/" not in stage_name("../../etc/passwd.mp3")


# -- library matching -----------------------------------------------------

def test_library_keys_reads_only_music_rows(tmp_path):
    db = tmp_path / "lib.sqlitedb"
    _library(db, [("Gypsy Wind", "Make Up City", 8), ("A Podcast", "Show", 4)])
    native = NativeMusic(opener=lambda: FakeTransport(library=str(db)))
    assert native.library_keys() == {track_key("Gypsy Wind", "Make Up City")}


def test_remote_hashes_marks_present_tracks_identical(tmp_path):
    db = tmp_path / "lib.sqlitedb"
    _library(db, [("Gypsy Wind", "Make Up City", 8)])
    native = NativeMusic(opener=lambda: FakeTransport(library=str(db)))
    have = _track("a.m4a", "gypsy wind", "make up city", sha="h1")
    new = _track("b.m4a", "Eyes of Mind", "Make Up City", sha="h2")
    assert native.remote_hashes([have, new]) == {"a.m4a": "h1"}


def test_remote_hashes_skips_the_phone_when_nothing_to_check():
    def boom():
        raise AssertionError("must not connect")
    assert NativeMusic(opener=boom).remote_hashes([]) == {}


def test_unreadable_library_is_a_clean_error():
    native = NativeMusic(opener=lambda: FakeTransport())
    with pytest.raises(NativeError, match="Music library"):
        native.library_keys()


# -- import ---------------------------------------------------------------

def test_push_stages_imports_then_cleans_up():
    t = FakeTransport({GIMPORT: (0, "gimport: gremlinImportWasSuccessful: {...}")})
    NativeMusic(opener=lambda: t).push("/music/03 - 心 song.m4a", "03 - 心 song.m4a")
    kinds = [c[0] for c in t.calls]
    assert kinds == ["exec", "put", "exec", "exec", "exec"]
    assert t.calls[1][2].startswith(nm.STAGING_DIR + "/")
    assert GIMPORT in t.calls[3][1]
    assert t.calls[4][1].startswith("rm -f ")  # staged copy always removed


def test_push_failure_raises_and_still_removes_staged_file():
    t = FakeTransport({GIMPORT: (255, "gimport: gremlinImport:didFailWithError: boom")})
    with pytest.raises(NativeError, match="import failed for x.mp3"):
        NativeMusic(opener=lambda: t).push("/m/x.mp3", "x.mp3")
    assert t.calls[-1][1].startswith("rm -f ")


def test_push_reuses_one_connection():
    opened = []

    def opener():
        opened.append(1)
        return FakeTransport({GIMPORT: (0, "gremlinImportWasSuccessful")})

    native = NativeMusic(opener=opener)
    native.push("/m/a.mp3", "a.mp3")
    native.push("/m/b.mp3", "b.mp3")
    assert len(opened) == 1


# -- status ---------------------------------------------------------------

def test_status_reports_version_and_gremlin():
    t = FakeTransport({"sw_vers": (0, "6.1.3\nGREMLIN_OK")})
    s = NativeMusic(opener=lambda: t).status(fresh=True)
    assert (s.available, s.gremlin_installed, s.ios_version) == (True, True, "6.1.3")
    assert t.closed


def test_status_without_gremlin_is_available_but_says_why():
    t = FakeTransport({"sw_vers": (1, "6.1.3")})  # chain exit code is meaningless
    s = NativeMusic(opener=lambda: t).status(fresh=True)
    assert s.available and not s.gremlin_installed
    assert "Gremlin" in s.reason


def test_status_when_ssh_fails_is_unavailable_with_reason():
    def opener():
        raise NativeError("Nothing answered on the phone's SSH port")
    s = NativeMusic(opener=opener).status(fresh=True)
    assert not s.available and "SSH" in s.reason


def test_status_is_cached_between_polls():
    n = []

    def opener():
        n.append(1)
        return FakeTransport({"sw_vers": (0, "6.1.3\nGREMLIN_OK")})

    native = NativeMusic(opener=opener)
    native.status()
    native.status()
    assert len(n) == 1


# -- Gremlin install ------------------------------------------------------

def test_install_refuses_on_checksum_mismatch_before_touching_phone(monkeypatch):
    opened = []
    native = NativeMusic(opener=lambda: opened.append(1) or FakeTransport())
    with pytest.raises(NativeError, match="checksum mismatch"):
        native.install_gremlin(fetch=lambda url: b"tampered")
    assert opened == []  # never even connected


def test_install_uploads_both_debs_and_runs_one_dpkg(monkeypatch):
    payloads = {n: n.encode() for n, _ in nm.GREMLIN_DEBS}
    monkeypatch.setattr(nm, "GREMLIN_DEBS", tuple(
        (n, hashlib.sha256(d).hexdigest()) for n, d in payloads.items()))
    t = FakeTransport({"sw_vers": (0, "6.1.3\nGREMLIN_OK")})
    native = NativeMusic(opener=lambda: t)
    status = native.install_gremlin(fetch=lambda url: payloads[url.rsplit("/", 1)[1]])
    puts = [c for c in t.calls if c[0] == "put"]
    dpkgs = [c[1] for c in t.calls if c[0] == "exec" and c[1].startswith("dpkg -i")]
    assert len(puts) == 2 and len(dpkgs) == 1
    assert all(p[2] in dpkgs[0] for p in puts)
    assert status.gremlin_installed


def test_install_surfaces_dpkg_failure(monkeypatch):
    payloads = {n: n.encode() for n, _ in nm.GREMLIN_DEBS}
    monkeypatch.setattr(nm, "GREMLIN_DEBS", tuple(
        (n, hashlib.sha256(d).hexdigest()) for n, d in payloads.items()))
    t = FakeTransport({"dpkg -i": (1, "dpkg: error processing")})
    with pytest.raises(NativeError, match="dpkg failed"):
        NativeMusic(opener=lambda: t).install_gremlin(
            fetch=lambda url: payloads[url.rsplit("/", 1)[1]])


def test_pinned_hashes_are_sha256_hex():
    for name, digest in nm.GREMLIN_DEBS:
        assert len(digest) == 64 and int(digest, 16) >= 0, name
    assert nm.GREMLIN_BASE_URL.endswith("/debs2.0/")


# -- API + sync through the mock -----------------------------------------

def _wait(job_id, timeout=5.0):
    end = time.time() + timeout
    while time.time() < end:
        j = client.get(f"/sync/jobs/{job_id}").json()
        if j["status"] in ("done", "error", "cancelled"):
            return j
        time.sleep(0.05)
    raise AssertionError("job stuck")


def _music(tmp_path, *names):
    for n in names:
        (tmp_path / n).write_bytes(n.encode())


def test_apps_lists_native_music_when_phone_is_jailbroken():
    reset_native_mock()
    apps = {a["bundle_id"]: a for a in client.get("/apps").json()}
    assert NATIVE_MUSIC_ID in apps
    assert apps[NATIVE_MUSIC_ID]["name"] == "Music app (jailbreak)"


def test_status_endpoint():
    reset_native_mock()
    body = client.get("/native/status").json()
    assert body["available"] and body["gremlin_installed"]


def test_install_requires_explicit_confirm():
    mock = reset_native_mock()
    mock.gremlin = False
    assert client.post("/native/install", json={}).status_code == 400
    assert client.post("/native/install", json={"confirm": False}).status_code == 400
    assert mock.gremlin is False
    ok = client.post("/native/install", json={"confirm": True})
    assert ok.status_code == 200 and ok.json()["gremlin_installed"] is True


def test_preview_pushes_new_and_flags_unplayable_formats(tmp_path):
    reset_native_mock()
    _music(tmp_path, "a.mp3", "b.m4a", "c.flac")
    body = {"app_bundle_id": NATIVE_MUSIC_ID, "music_dir": str(tmp_path)}
    prev = client.post("/sync/preview", json=body).json()
    assert [i["filename"] for i in prev["to_push"]] == ["a.mp3", "b.m4a"]
    flac = [i for i in prev["to_skip"] if i["filename"] == "c.flac"]
    assert flac and "iOS 6" in flac[0]["reason"]
    assert prev["to_delete"] == []


def test_second_run_skips_what_the_phone_already_has(tmp_path):
    mock = reset_native_mock()
    _music(tmp_path, "a.mp3", "b.mp3")
    body = {"app_bundle_id": NATIVE_MUSIC_ID, "music_dir": str(tmp_path)}
    first = client.post("/sync/run", json=body).json()
    assert sorted(first["pushed"]) == ["a.mp3", "b.mp3"]
    again = client.post("/sync/run", json=body).json()
    assert again["pushed"] == []
    assert mock.imported == ["a.mp3", "b.mp3"]  # nothing sent twice


def test_mirror_delete_never_removes_songs_from_music_app(tmp_path):
    mock = reset_native_mock()
    _music(tmp_path, "a.mp3")
    body = {"app_bundle_id": NATIVE_MUSIC_ID, "music_dir": str(tmp_path),
            "mirror_delete": True}
    run = client.post("/sync/run", json=body).json()
    assert run["deleted"] == [] and run["pushed"] == ["a.mp3"]
    assert mock.imported == ["a.mp3"]


def test_background_job_imports_and_reports_progress(tmp_path):
    reset_native_mock()
    reset_jobs()
    _music(tmp_path, "a.mp3", "b.mp3")
    body = {"app_bundle_id": NATIVE_MUSIC_ID, "music_dir": str(tmp_path)}
    done = _wait(client.post("/sync/jobs", json=body).json()["id"])
    assert done["status"] == "done"
    assert sorted(done["pushed"]) == ["a.mp3", "b.mp3"] and done["done"] == 2


def test_job_error_when_gremlin_missing_is_visible(tmp_path):
    mock = reset_native_mock()
    mock.gremlin = False
    reset_jobs()
    _music(tmp_path, "a.mp3")
    body = {"app_bundle_id": NATIVE_MUSIC_ID, "music_dir": str(tmp_path)}
    done = _wait(client.post("/sync/jobs", json=body).json()["id"])
    assert done["status"] == "error" and "Gremlin" in done["error"]


def test_run_maps_phone_failure_to_502(tmp_path):
    mock = reset_native_mock()
    mock.gremlin = False
    _music(tmp_path, "a.mp3")
    body = {"app_bundle_id": NATIVE_MUSIC_ID, "music_dir": str(tmp_path)}
    r = client.post("/sync/run", json=body)
    assert r.status_code == 502 and "Gremlin" in r.json()["detail"]


# -- SshTransport plumbing (stand-in iproxy/ssh/scp executables) -----------

def _shims(tmp_path, monkeypatch, reply="", rc=0):
    """Fake binaries on PATH that log their argv and the askpass password."""
    bindir = tmp_path / "bin"
    bindir.mkdir()
    log = tmp_path / "shim.log"
    (bindir / "iproxy").write_text('#!/bin/sh\necho "iproxy $*" >> "$SHIM_LOG"\nexec sleep 30\n')
    body = ('#!/bin/sh\necho "$(basename "$0") $*" >> "$SHIM_LOG"\n'
            '[ -x "$SSH_ASKPASS" ] && echo "askpass=$("$SSH_ASKPASS")" >> "$SHIM_LOG"\n'
            'echo "$SHIM_REPLY"\nexit "$SHIM_RC"\n')
    for name in ("ssh", "scp"):
        (bindir / name).write_text(body)
    for f in bindir.iterdir():
        f.chmod(0o755)
    monkeypatch.setenv("PATH", f"{bindir}:{os.environ['PATH']}")
    monkeypatch.setenv("SHIM_LOG", str(log))
    monkeypatch.setenv("SHIM_REPLY", reply)
    monkeypatch.setenv("SHIM_RC", str(rc))
    return log


def test_ssh_transport_command_lines_and_cleanup(tmp_path, monkeypatch):
    log = _shims(tmp_path, monkeypatch, reply="ok")
    t = nm.SshTransport("UDID123", "s3cret")
    t.open(attempts=2)
    workdir = t._dir
    proxy = t._proxy
    assert os.path.isdir(workdir)
    assert t.exec("echo hi")[0] == 0
    t.put("/music/a.mp3", "/var/mobile/Media/Downloads/freetunes-import/a.mp3")
    t.close()
    text = log.read_text()
    assert f"iproxy -u UDID123 {t._port}:22" in text
    # Old iOS OpenSSH only speaks ssh-rsa; password comes from askpass, never argv.
    assert "HostKeyAlgorithms=+ssh-rsa" in text and "PubkeyAuthentication=no" in text
    assert "askpass=s3cret" in text
    assert "s3cret" not in text.replace("askpass=s3cret", "")
    assert f"-p {t._port} root@127.0.0.1 echo hi" in text
    assert "scp -O -q" in text and f"-P {t._port}" in text
    assert "root@127.0.0.1:/var/mobile/Media/Downloads/freetunes-import/a.mp3" in text
    assert "-O exit root@127.0.0.1" in text  # control master shut down
    # Nothing left behind: temp dir removed, tunnel terminated.
    assert not os.path.exists(workdir)
    assert proxy.poll() is not None


def test_ssh_transport_wrong_password_fails_fast_with_hint(tmp_path, monkeypatch):
    log = _shims(tmp_path, monkeypatch, reply="Permission denied, please try again.", rc=255)
    t = nm.SshTransport("U", "nope")
    with pytest.raises(NativeError, match="wrong root password"):
        t.open(attempts=5)
    # Retrying a wrong password only risks locking the device: exactly one try.
    assert log.read_text().count("ssh ") == 1 + 1  # 1 attempt + control-master exit
    assert t._proxy is None and t._dir == ""


def test_ssh_transport_unreachable_port_message(tmp_path, monkeypatch):
    _shims(tmp_path, monkeypatch, reply="Connection closed by 127.0.0.1 port 1", rc=255)
    with pytest.raises(NativeError, match="jailbroken"):
        nm.SshTransport("U", "alpine").open(attempts=2)


def test_ssh_transport_reports_missing_tools(tmp_path, monkeypatch):
    monkeypatch.setenv("PATH", str(tmp_path))  # nothing installed
    with pytest.raises(NativeError, match="iproxy not found"):
        nm.SshTransport("U", "alpine").open()


def test_clean_drops_openssh_quantum_banner():
    noisy = ("** WARNING: connection is not using a post-quantum key exchange algorithm.\n"
             "** This session may be vulnerable to \"store now, decrypt later\" attacks.\n"
             "** The server may need to be upgraded. See https://openssh.com/pq.html\n"
             "real output\n")
    assert nm._clean(noisy) == "real output"


# -- shared connection lifetime -------------------------------------------

def test_connection_survives_until_the_last_user_leaves():
    """A preview finishing must not cut off a sync job still importing."""
    opened: list[FakeTransport] = []

    def opener():
        opened.append(FakeTransport({GIMPORT: (0, "gremlinImportWasSuccessful")}))
        return opened[-1]

    native = NativeMusic(opener=opener)
    native.acquire()  # the running job
    native.acquire()  # a preview started meanwhile
    native.push("/m/a.mp3", "a.mp3")
    native.release()  # preview done
    assert not opened[0].closed
    native.push("/m/b.mp3", "b.mp3")  # job continues on the same connection
    assert len(opened) == 1
    native.release()  # job done
    assert opened[0].closed
    native.release()  # extra release is harmless
    native.push("/m/c.mp3", "c.mp3")  # a later user reconnects cleanly
    assert len(opened) == 2


def test_status_probe_uses_the_fast_opener():
    calls = {"full": 0, "quick": 0}

    class Probe(NativeMusic):
        def _open_ssh(self, attempts: int = 6):
            calls["quick" if attempts == 2 else "full"] += 1
            raise NativeError("no ssh")

    Probe().status(fresh=True)
    assert calls == {"full": 0, "quick": 1}
