from fastapi import APIRouter, HTTPException

from ..models import NativeInstallRequest, NativeStatus
from ..services.native_music import NativeError, get_native

router = APIRouter(prefix="/native", tags=["native"])


@router.get("/status", response_model=NativeStatus)
def status(fresh: bool = False) -> NativeStatus:
    return get_native().status(fresh=fresh)


@router.post("/install", response_model=NativeStatus)
def install(req: NativeInstallRequest) -> NativeStatus:
    """Install Gremlin (hash-pinned) on the phone. Needs `confirm: true`."""
    if not req.confirm:
        raise HTTPException(
            status_code=400,
            detail="Installing Gremlin changes the phone's system files; "
                   "send confirm=true to proceed")
    native = get_native()
    native.acquire()
    try:
        return native.install_gremlin()
    except NativeError as e:
        raise HTTPException(status_code=502, detail=str(e)) from e
    finally:
        native.release()
