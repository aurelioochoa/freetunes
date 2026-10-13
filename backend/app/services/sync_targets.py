"""Where a sync sends its files: a File Sharing app (AFC) or the Music app.

Router and background jobs talk to this seam only, so adding a target never
touches the diff/push loops.
"""
from __future__ import annotations

import os
from typing import Protocol

from ..models import SyncAction, SyncItem, SyncPreview, Track
from .afc import get_afc
from .native_music import (
    NATIVE_EXTS,
    NATIVE_MUSIC_ID,
    NativeError,
    get_native,
)
from .sync_plan import plan_sync


class SyncTarget(Protocol):
    def plan(self, local: list[Track], mirror_delete: bool) -> SyncPreview: ...
    def push(self, track: Track) -> None: ...
    def delete(self, filename: str) -> None: ...
    def close(self) -> None: ...


class AfcTarget:
    def __init__(self, bundle_id: str) -> None:
        self.bundle_id = bundle_id

    def plan(self, local: list[Track], mirror_delete: bool) -> SyncPreview:
        remote = {f.filename: f.sha256 for f in get_afc().list_docs(self.bundle_id)}
        return plan_sync(local, remote, self.bundle_id, mirror_delete)

    def push(self, track: Track) -> None:
        get_afc().push(self.bundle_id, track.path, track.filename)

    def delete(self, filename: str) -> None:
        get_afc().delete(self.bundle_id, filename)

    def close(self) -> None:
        return None


class NativeTarget:
    """The iPhone's own Music app via Gremlin (jailbroken devices only)."""

    def __init__(self) -> None:
        # Refcounted shared connection: see NativeMusic.acquire/release.
        get_native().acquire()

    def plan(self, local: list[Track], mirror_delete: bool) -> SyncPreview:
        # mirror_delete is ignored on purpose: songs cannot be removed from
        # the Music library from here, so a plan never contains deletes.
        native = get_native()
        supported = [t for t in local
                     if os.path.splitext(t.filename)[1].lower() in NATIVE_EXTS]
        preview = plan_sync(supported, native.remote_hashes(supported),
                            NATIVE_MUSIC_ID, mirror_delete=False)
        for t in local:
            ext = os.path.splitext(t.filename)[1].lower()
            if ext not in NATIVE_EXTS:
                preview.to_skip.append(SyncItem(
                    filename=t.filename, action=SyncAction.skip, size=t.size,
                    reason=f"{ext} does not play in iOS 6 Music - convert to m4a/mp3"))
        preview.to_skip.sort(key=lambda i: i.filename)
        return preview

    def push(self, track: Track) -> None:
        get_native().push(track.path, track.filename)

    def delete(self, filename: str) -> None:
        raise NativeError("Removing songs from the Music app is not supported - "
                          "delete them on the phone")

    def close(self) -> None:
        get_native().release()


def get_sync_target(bundle_id: str) -> SyncTarget:
    if bundle_id == NATIVE_MUSIC_ID:
        return NativeTarget()
    return AfcTarget(bundle_id)
