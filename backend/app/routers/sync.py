from fastapi import APIRouter, HTTPException

from ..models import SyncJob, SyncPreview, SyncRunRequest
from ..services import sync_jobs
from ..services.native_music import NativeError
from ..services.sync_plan import scan_for_target
from ..services.sync_targets import SyncTarget, get_sync_target

router = APIRouter(prefix="/sync", tags=["sync"])

def _scan(music_dir: str, bundle_id: str):
    return scan_for_target(music_dir, bundle_id)


def _plan(target: SyncTarget, req: SyncRunRequest) -> SyncPreview:
    local = _scan(req.music_dir, req.app_bundle_id)
    try:
        return target.plan(local, req.mirror_delete)
    except NativeError as e:
        raise HTTPException(status_code=502, detail=str(e)) from e


@router.post("/preview", response_model=SyncPreview)
def preview(req: SyncRunRequest) -> SyncPreview:
    target = get_sync_target(req.app_bundle_id)
    try:
        return _plan(target, req)
    finally:
        target.close()


@router.post("/run")
def run(req: SyncRunRequest) -> dict:
    target = get_sync_target(req.app_bundle_id)
    try:
        local = _scan(req.music_dir, req.app_bundle_id)
        by_name = {t.filename: t for t in local}
        prev = _plan(target, req)
        if req.dry_run:
            return {"dry_run": True, "pushed": [], "deleted": [],
                    "preview": prev.model_dump()}
        only = set(req.only) if req.only else None
        excluded = set(req.exclude) if req.exclude else set()

        def _wanted(name: str) -> bool:
            if name in excluded:
                return False
            return only is None or name in only

        pushed: list[str] = []
        for item in prev.to_push:
            if not _wanted(item.filename):
                continue
            track = by_name.get(item.filename)
            if track is None:
                continue
            try:
                target.push(track)
            except NativeError as e:
                raise HTTPException(status_code=502, detail=str(e)) from e
            pushed.append(item.filename)
        deleted: list[str] = []
        if req.mirror_delete:
            for item in prev.to_delete:
                if not _wanted(item.filename):
                    continue
                target.delete(item.filename)
                deleted.append(item.filename)
        return {"dry_run": False, "pushed": pushed, "deleted": deleted,
                "skipped": [i.filename for i in prev.to_skip]}
    finally:
        target.close()


@router.post("/jobs", response_model=SyncJob)
def start_job(req: SyncRunRequest) -> dict:
    return sync_jobs.start_job(
        req.app_bundle_id, req.music_dir, req.mirror_delete,
        req.only, req.exclude)


@router.get("/jobs", response_model=list[SyncJob])
def jobs() -> list[dict]:
    return sync_jobs.list_jobs()


@router.get("/jobs/{job_id}", response_model=SyncJob)
def job(job_id: str) -> dict:
    j = sync_jobs.get_job(job_id)
    if j is None:
        raise HTTPException(status_code=404, detail="unknown sync job")
    return j


@router.post("/jobs/{job_id}/cancel", response_model=SyncJob)
def cancel(job_id: str) -> dict:
    j = sync_jobs.cancel_job(job_id)
    if j is None:
        raise HTTPException(status_code=404, detail="unknown sync job")
    return j
