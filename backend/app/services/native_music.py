"""Native Music-app sync for jailbroken iOS 6 devices (SSH + Gremlin).

Apple signs every row of the Music library (`item_extra.integrity` comes from
`ML3TrackIntegrityCompute`), so songs written straight into
`MediaLibrary.sqlitedb` are listed but refuse to play ("Invalid media item").
The supported way in is Gremlin, a Cydia framework whose `gimport` tool asks
`itunesstored` to register the file with the system's own code.

Flow per song: SFTP the file to a staging folder, run
`/usr/local/bin/gimport <file>`, delete the staged copy. Whether a song is
already on the phone is decided by reading the phone's library database
(title + album), so re-running a sync only sends what is new.

All USB traffic goes through `iproxy` (libimobiledevice) and the system
`ssh`/`scp` binaries: iOS 6 only speaks `ssh-rsa`/SHA-1, which current
pure-Python SSH libraries have dropped.
"""
from __future__ import annotations

import hashlib
import os
import re
import shlex
import shutil
import socket
import sqlite3
import subprocess
import tempfile
import threading
import time
import unicodedata
import urllib.request
from collections.abc import Callable
from typing import Protocol

from ..models import NativeStatus, Track

NATIVE_MUSIC_ID = "ios.native.music"
NATIVE_MUSIC_NAME = "Music app (jailbreak)"

#: What Gremlin's iTunes importer registers (its Info.plist document types).
#: flac/opus/ogg/wav never play in iOS 6 Music, so they are not offered.
NATIVE_EXTS = {".mp3", ".m4a", ".aac"}

STAGING_DIR = "/var/mobile/Media/Downloads/freetunes-import"
LIBRARY_DIR = "/var/mobile/Media/iTunes_Control/iTunes"
GIMPORT = "/usr/local/bin/gimport"

#: Gremlin Framework 3.0.2 + Plugin Pack 1.6 from the BigBoss Cydia repo. The
#: repo is plain HTTP, so the pinned SHA-256s (taken from the repo index and
#: re-verified against the downloaded files) are what make this safe.
GREMLIN_BASE_URL = "http://apt.thebigboss.org/repofiles/cydia/debs2.0/"
GREMLIN_DEBS: tuple[tuple[str, str], ...] = (
    ("co.cocoanuts.gremlin_3.0.2-1_iphoneos-arm.deb",
     "28cfdc48d9acc4cb7038f7d853c89f971ba0bb9f4cc1116591fce8d46c7e9f45"),
    ("gremlinplugins_1.6-1.deb",
     "3cd6eeab61e676e333d9c61b39200f82bf334616ea05239b0a7b21d9d185d93f"),
)

STATUS_TTL_SECONDS = 30.0
_NOISE = ("post-quantum", "store now, decrypt later", "server may need to be upgraded")


class NativeError(RuntimeError):
    """A failure the UI can show verbatim."""


class Transport(Protocol):
    def exec(self, command: str, timeout: float = 60) -> tuple[int, str]: ...
    def put(self, local: str, remote: str) -> None: ...
    def get(self, remote: str, local: str) -> None: ...
    def close(self) -> None: ...


def _clean(text: str) -> str:
    """Drop OpenSSH's post-quantum banner, which older servers trigger."""
    keep = [ln for ln in text.splitlines()
            if ln.strip() and not ln.startswith("**")
            and not any(n in ln for n in _NOISE)]
    return "\n".join(keep)


def _explain(output: str) -> str:
    low = output.lower()
    if "permission denied" in low or "authentication" in low:
        return ("SSH login failed - wrong root password "
                "(set FREETUNES_JB_PASSWORD, default is alpine)")
    if any(k in low for k in ("connection refused", "closed by", "reset by",
                              "banner", "timed out", "no route")):
        return ("Nothing answered on the phone's SSH port - is it jailbroken "
                "with OpenSSH installed, unlocked and awake?")
    return _clean(output)[-300:] or "SSH connection failed"


def _free_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return int(s.getsockname()[1])


class SshTransport:
    """`ssh`/`scp` through an `iproxy` USB tunnel, one shared connection."""

    def __init__(self, udid: str, password: str, remote_port: int = 22) -> None:
        self.udid = udid
        self.password = password
        self.remote_port = remote_port
        self._dir = ""
        self._port = 0
        self._proxy: subprocess.Popen | None = None
        self._env: dict[str, str] = {}

    def _common(self) -> list[str]:
        # Old iOS OpenSSH only offers ssh-rsa; StrictHostKeyChecking is off
        # because the link is a USB tunnel to a device the user plugged in.
        return [
            "-o", "HostKeyAlgorithms=+ssh-rsa",
            "-o", "PubkeyAcceptedAlgorithms=+ssh-rsa",
            "-o", "StrictHostKeyChecking=no",
            "-o", "UserKnownHostsFile=/dev/null",
            "-o", "LogLevel=ERROR",
            "-o", "PubkeyAuthentication=no",
            "-o", "NumberOfPasswordPrompts=1",
            "-o", "ConnectTimeout=10",
            "-o", "ControlMaster=auto",
            "-o", f"ControlPath={self._dir}/cm",
            "-o", "ControlPersist=120",
        ]

    def open(self, attempts: int = 6) -> None:
        for tool in ("iproxy", "ssh", "scp"):
            if shutil.which(tool) is None:
                raise NativeError(f"{tool} not found - install libimobiledevice "
                                  "and OpenSSH client")
        self._dir = tempfile.mkdtemp(prefix="ft-ssh-")
        askpass = os.path.join(self._dir, "askpass.sh")
        with open(askpass, "w") as f:
            f.write('#!/bin/sh\nprintf "%s\\n" "$FREETUNES_JB_PASSWORD"\n')
        os.chmod(askpass, 0o700)
        self._env = {**os.environ, "SSH_ASKPASS": askpass,
                     "SSH_ASKPASS_REQUIRE": "force",
                     "FREETUNES_JB_PASSWORD": self.password,
                     "DISPLAY": os.environ.get("DISPLAY") or "freetunes"}
        self._port = _free_port()
        self._proxy = subprocess.Popen(
            ["iproxy", "-u", self.udid, f"{self._port}:{self.remote_port}"],
            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        last = ""
        for _ in range(attempts):
            time.sleep(0.5)
            if self._proxy.poll() is not None:
                break
            rc, out = self.exec("true", timeout=20)
            if rc == 0:
                return
            last = out
            if "permission denied" in out.lower():
                break
        self.close()
        raise NativeError(_explain(last))

    def _run(self, argv: list[str], timeout: float) -> tuple[int, str]:
        try:
            p = subprocess.run(argv, env=self._env, capture_output=True, text=True,
                               timeout=timeout, stdin=subprocess.DEVNULL)
        except subprocess.TimeoutExpired as e:
            raise NativeError(f"phone did not answer within {timeout:.0f}s") from e
        except OSError as e:
            raise NativeError(str(e)) from e
        return p.returncode, _clean((p.stdout or "") + "\n" + (p.stderr or ""))

    def exec(self, command: str, timeout: float = 60) -> tuple[int, str]:
        return self._run(["ssh", *self._common(), "-p", str(self._port),
                          "root@127.0.0.1", command], timeout)

    def put(self, local: str, remote: str) -> None:
        rc, out = self._run(["scp", "-O", "-q", *self._common(), "-P", str(self._port),
                             local, f"root@127.0.0.1:{remote}"], 600)
        if rc != 0:
            raise NativeError(f"upload failed: {_explain(out)}")

    def get(self, remote: str, local: str) -> None:
        rc, out = self._run(["scp", "-O", "-q", *self._common(), "-P", str(self._port),
                             f"root@127.0.0.1:{remote}", local], 120)
        if rc != 0:
            raise FileNotFoundError(remote)

    def close(self) -> None:
        if self._dir and self._port:
            try:
                subprocess.run(["ssh", *self._common(), "-p", str(self._port),
                                "-O", "exit", "root@127.0.0.1"], env=self._env,
                               capture_output=True, timeout=5,
                               stdin=subprocess.DEVNULL)
            except (OSError, subprocess.SubprocessError):
                pass
        if self._proxy is not None:
            self._proxy.terminate()
            try:
                self._proxy.wait(timeout=3)
            except subprocess.TimeoutExpired:
                self._proxy.kill()
            self._proxy = None
        if self._dir:
            shutil.rmtree(self._dir, ignore_errors=True)
            self._dir = ""


def _norm(text: str) -> str:
    return unicodedata.normalize("NFKC", text or "").casefold().strip()


def track_key(title: str, album: str) -> tuple[str, str]:
    return (_norm(title), _norm(album))


def stage_name(filename: str) -> str:
    """ASCII-safe staging name: no spaces or shell metacharacters on the phone."""
    stem, ext = os.path.splitext(os.path.basename(filename))
    safe = re.sub(r"[^A-Za-z0-9._-]+", "_", stem).strip("._") or "track"
    return safe[:80] + ext.lower()


def _http_get(url: str) -> bytes:
    with urllib.request.urlopen(url, timeout=60) as r:  # noqa: S310 - pinned by sha256
        return r.read(8 * 1024 * 1024)


_LIBRARY_SQL = (
    "SELECT x.title, IFNULL(a.album, '') FROM item i "
    "JOIN item_extra x ON x.item_pid = i.item_pid "
    "LEFT JOIN album a ON a.album_pid = i.album_pid WHERE i.media_type = 8"
)


class NativeMusic:
    def __init__(self, udid: str | None = None, password: str | None = None,
                 opener: Callable[[], Transport] | None = None) -> None:
        self._udid = udid
        self._password = password
        self._opener = opener or self._open_ssh
        # Status is polled with /apps: on a phone without SSH, fail fast
        # (2 tries) instead of the full retry budget an import gets.
        self._probe_opener = opener or (lambda: self._open_ssh(attempts=2))
        self._lock = threading.RLock()
        self._job: Transport | None = None
        self._users = 0
        self._status: tuple[float, NativeStatus] | None = None

    # -- connection -------------------------------------------------------
    def _resolve_udid(self) -> str:
        if self._udid:
            return self._udid
        try:
            p = subprocess.run(["idevice_id", "-l"], capture_output=True,
                               text=True, timeout=8)
        except (OSError, subprocess.SubprocessError) as e:
            raise NativeError("idevice_id not found - install libimobiledevice") from e
        ids = [ln.strip() for ln in p.stdout.splitlines() if ln.strip()]
        if not ids:
            raise NativeError("No iPhone connected")
        return ids[0]

    def _open_ssh(self, attempts: int = 6) -> Transport:
        password = self._password or os.environ.get("FREETUNES_JB_PASSWORD", "alpine")
        t = SshTransport(self._resolve_udid(), password)
        t.open(attempts=attempts)
        return t

    def _transport(self) -> Transport:
        with self._lock:
            if self._job is None:
                self._job = self._opener()
            return self._job

    def acquire(self) -> None:
        """Join the shared connection; pair every call with `release()`."""
        with self._lock:
            self._users += 1

    def release(self) -> None:
        """Leave it; the last one out closes it (a preview must not cut off a
        sync job that is mid-import)."""
        with self._lock:
            self._users = max(0, self._users - 1)
            if self._users == 0:
                self.close()

    def close(self) -> None:
        with self._lock:
            if self._job is not None:
                self._job.close()
                self._job = None

    # -- status -----------------------------------------------------------
    def status(self, fresh: bool = False) -> NativeStatus:
        with self._lock:
            now = time.monotonic()
            if not fresh and self._status and now - self._status[0] < STATUS_TTL_SECONDS:
                return self._status[1]
        try:
            t = self._probe_opener()
        except NativeError as e:
            result = NativeStatus(reason=str(e))
        else:
            try:
                # The chain's exit code is meaningless (it fails when Gremlin is
                # missing); a login that got this far is what makes it available.
                _, out = t.exec(
                    "sw_vers -productVersion; "
                    f"test -x {GIMPORT} && dpkg -s co.cocoanuts.gremlin "
                    ">/dev/null 2>&1 && echo GREMLIN_OK", timeout=20)
                lines = out.splitlines()
                version = next((ln.strip() for ln in lines
                                if re.fullmatch(r"\d+(\.\d+)*", ln.strip())), "")
                result = NativeStatus(available=True,
                                      gremlin_installed="GREMLIN_OK" in lines,
                                      ios_version=version)
            except NativeError as e:
                result = NativeStatus(reason=str(e))
            finally:
                t.close()
        if result.available and not result.gremlin_installed:
            result.reason = "Gremlin is not installed on the phone"
        with self._lock:
            self._status = (time.monotonic(), result)
        return result

    # -- library ----------------------------------------------------------
    def library_keys(self) -> set[tuple[str, str]]:
        t = self._transport()
        with tempfile.TemporaryDirectory(prefix="ft-lib-") as tmp:
            db = os.path.join(tmp, "MediaLibrary.sqlitedb")
            try:
                t.get(f"{LIBRARY_DIR}/MediaLibrary.sqlitedb", db)
            except FileNotFoundError as e:
                raise NativeError("Could not read the phone's Music library") from e
            for suffix in ("-wal", "-shm"):
                try:
                    t.get(f"{LIBRARY_DIR}/MediaLibrary.sqlitedb{suffix}", db + suffix)
                except FileNotFoundError:
                    pass
            con = sqlite3.connect(db)
            try:
                rows = con.execute(_LIBRARY_SQL).fetchall()
            except sqlite3.DatabaseError as e:
                raise NativeError(f"Unreadable Music library: {e}") from e
            finally:
                con.close()
        return {track_key(title, album) for title, album in rows}

    def remote_hashes(self, local: list[Track]) -> dict[str, str]:
        """{filename: sha256} for local tracks the phone already has.

        Feeding local hashes back means `plan_sync` reports them identical.
        """
        if not local:
            return {}
        have = self.library_keys()
        return {t.filename: t.sha256 for t in local
                if track_key(t.title, t.album) in have}

    # -- import -----------------------------------------------------------
    def push(self, local_path: str, filename: str) -> None:
        t = self._transport()
        remote = f"{STAGING_DIR}/{stage_name(filename)}"
        rc, out = t.exec(f"mkdir -p {shlex.quote(STAGING_DIR)}")
        if rc != 0:
            raise NativeError(f"cannot create staging folder: {out}")
        t.put(local_path, remote)
        try:
            t.exec(f"chmod 644 {shlex.quote(remote)}")
            _, out = t.exec(f"{GIMPORT} {shlex.quote(remote)} 2>&1", timeout=300)
            if "gremlinImportWasSuccessful" not in out:
                raise NativeError(f"Music import failed for {filename}: {out[-200:]}")
        finally:
            t.exec(f"rm -f {shlex.quote(remote)}")

    def install_gremlin(self, fetch: Callable[[str], bytes] | None = None) -> NativeStatus:
        """Install Gremlin from the pinned BigBoss debs. Aborts on any hash mismatch."""
        fetch = fetch or _http_get
        blobs: list[tuple[str, bytes]] = []
        for name, digest in GREMLIN_DEBS:
            data = fetch(GREMLIN_BASE_URL + name)
            if hashlib.sha256(data).hexdigest() != digest:
                raise NativeError(f"{name}: checksum mismatch - refusing to install")
            blobs.append((name, data))
        t = self._transport()
        remotes: list[str] = []
        with tempfile.TemporaryDirectory(prefix="ft-deb-") as tmp:
            for name, data in blobs:
                path = os.path.join(tmp, name)
                with open(path, "wb") as f:
                    f.write(data)
                remote = f"/tmp/{name}"
                t.put(path, remote)
                remotes.append(remote)
        # One dpkg call: the two packages depend on each other.
        rc, out = t.exec("dpkg -i " + " ".join(shlex.quote(r) for r in remotes)
                         + " 2>&1", timeout=180)
        t.exec("rm -f " + " ".join(shlex.quote(r) for r in remotes))
        if rc != 0:
            raise NativeError(f"dpkg failed: {out[-300:]}")
        return self.status(fresh=True)


class MockNativeMusic(NativeMusic):
    """In-memory phone for tests and `FREETUNES_MOCK=1` dev."""

    def __init__(self) -> None:
        super().__init__(opener=lambda: (_ for _ in ()).throw(
            NativeError("mock has no transport")))
        self.library: set[tuple[str, str]] = set()
        self.imported: list[str] = []
        self.gremlin = True

    def status(self, fresh: bool = False) -> NativeStatus:
        return NativeStatus(
            available=True, gremlin_installed=self.gremlin, ios_version="6.1.3",
            reason="" if self.gremlin else "Gremlin is not installed on the phone")

    def library_keys(self) -> set[tuple[str, str]]:
        return set(self.library)

    def push(self, local_path: str, filename: str) -> None:
        from .sync_plan import _tag
        if not self.gremlin:
            raise NativeError("Gremlin is not installed on the phone")
        meta = _tag(local_path)
        self.library.add(track_key(meta["title"] or os.path.splitext(filename)[0],
                                   meta["album"]))
        self.imported.append(filename)

    def install_gremlin(self, fetch: Callable[[str], bytes] | None = None) -> NativeStatus:
        self.gremlin = True
        return self.status()

    def acquire(self) -> None:
        return None

    def release(self) -> None:
        return None

    def close(self) -> None:
        return None


_native: NativeMusic | None = None


def get_native() -> NativeMusic:
    global _native
    if _native is None:
        mock = os.environ.get("FREETUNES_MOCK", "0") == "1"
        _native = MockNativeMusic() if mock else NativeMusic()
    return _native


def reset_native_mock() -> MockNativeMusic:
    global _native
    _native = MockNativeMusic()
    return _native
