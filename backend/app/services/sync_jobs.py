"""Background sync jobs with progress, cancel, and history.

The old POST /sync/run blocks until every file is pushed — the UI can only
show a spinner. Jobs run the same push/delete loop on a worker thread and
expose polled progress so the UI can render a bar, a Cancel button, and a
finished history.
"""
from __future__ import annotations

import threading
import time
import uuid
from dataclasses import dataclass, field


@dataclass
class _JobState:
    id: str
    app_bundle_id: str
    music_dir: str
    mirror_delete: bool = False
    only: list[str] | None = None
    exclude: list[str] | None = None
    status: str = "queued"
    total: int = 0
    done: int = 0
    pushed: list[str] = field(default_factory=list)
    deleted: list[str] = field(default_factory=list)
    skipped: list[str] = field(default_factory=list)
    current: str = ""
    error: str = ""
    created_at: str = ""
    finished_at: str | None = None
    cancel_event: threading.Event = field(default_factory=threading.Event)


_lock = threading.Lock()
_jobs: dict[str, _JobState] = {}
_order: list[str] = []  # creation order; history = last finished
_MAX_KEPT = 30


def _now() -> str:
    return time.strftime("%Y-%m-%dT%H:%M:%S")


def _to_dict(j: _JobState) -> dict:
    return {
        "id": j.id,
        "app_bundle_id": j.app_bundle_id,
        "status": j.status,
        "total": j.total,
        "done": j.done,
        "pushed": list(j.pushed),
        "deleted": list(j.deleted),
        "skipped": list(j.skipped),
        "current": j.current,
        "error": j.error,
        "created_at": j.created_at,
        "finished_at": j.finished_at,
    }


def list_jobs() -> list[dict]:
    with _lock:
        # Newest first; active jobs float above finished ones.
        ordered = sorted(
            (_jobs[k] for k in _order if k in _jobs),
            key=lambda j: (j.finished_at is None, j.created_at),
            reverse=True,
        )
        return [_to_dict(j) for j in ordered]


def get_job(job_id: str) -> dict | None:
    with _lock:
        j = _jobs.get(job_id)
        return _to_dict(j) if j else None


def cancel_job(job_id: str) -> dict | None:
    with _lock:
        j = _jobs.get(job_id)
        if j is None:
            return None
        if j.status in ("queued", "running"):
            j.cancel_event.set()
            # If still queued (worker hasn't picked it up), flip now;
            # the worker re-checks the event before starting.
            if j.status == "queued":
                j.status = "cancelled"
                j.finished_at = _now()
        return _to_dict(j)


def reset_jobs() -> None:
    with _lock:
        _jobs.clear()
        _order.clear()


def _apply_filter(names: list[str], only: list[str] | None,
                  exclude: list[str] | None) -> list[str]:
    out = list(names)
    if only:
        keep = set(only)
        out = [n for n in out if n in keep]
    if exclude:
        drop = set(exclude)
        out = [n for n in out if n not in drop]
    return out


def start_job(app_bundle_id: str, music_dir: str, mirror_delete: bool = False,
              only: list[str] | None = None,
              exclude: list[str] | None = None) -> dict:
    # Local imports: keep module import side-effect free for tests.
    from .sync_plan import scan_for_target
    from .sync_targets import get_sync_target

    job = _JobState(
        id=uuid.uuid4().hex[:12],
        app_bundle_id=app_bundle_id,
        music_dir=music_dir,
        mirror_delete=mirror_delete,
        only=list(only) if only else None,
        exclude=list(exclude) if exclude else None,
        created_at=_now(),
    )
    with _lock:
        _jobs[job.id] = job
        _order.append(job.id)
        while len(_order) > _MAX_KEPT:
            old = _order.pop(0)
            _jobs.pop(old, None)

    def _work() -> None:
        target = None
        try:
            with _lock:
                if job.cancel_event.is_set():
                    job.status = "cancelled"
                    job.finished_at = _now()
                    return
                job.status = "running"
            target = get_sync_target(app_bundle_id)
            local = scan_for_target(music_dir, app_bundle_id)
            by_name = {t.filename: t for t in local}
            prev = target.plan(local, mirror_delete)
            push_names = _apply_filter(
                [i.filename for i in prev.to_push], only, exclude)
            del_names = _apply_filter(
                [i.filename for i in prev.to_delete], only, exclude) \
                if mirror_delete else []
            skip_names = [i.filename for i in prev.to_skip]
            with _lock:
                job.total = len(push_names) + len(del_names)
                job.skipped = skip_names
            for name in push_names:
                if job.cancel_event.is_set():
                    break
                with _lock:
                    job.current = name
                track = by_name.get(name)
                if track is not None:
                    target.push(track)
                    with _lock:
                        job.pushed.append(name)
                with _lock:
                    job.done += 1
            for name in del_names:
                if job.cancel_event.is_set():
                    break
                with _lock:
                    job.current = name
                target.delete(name)
                with _lock:
                    job.deleted.append(name)
                    job.done += 1
            with _lock:
                if job.cancel_event.is_set():
                    job.status = "cancelled"
                else:
                    job.status = "done"
                    job.current = ""
                job.finished_at = _now()
        except Exception as exc:  # noqa: BLE001 — surfaced as job.error
            with _lock:
                job.status = "error"
                job.error = str(exc)
                job.finished_at = _now()
        finally:
            if target is not None:
                target.close()

    threading.Thread(target=_work, daemon=True).start()
    with _lock:
        return _to_dict(job)
