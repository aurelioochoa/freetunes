import os

from fastapi import APIRouter, HTTPException, Query
from fastapi.responses import FileResponse, Response

from ..models import Audiobook, Track
from ..services.library_extras import audiobook_duration_chapters, opds_feed, scan_audiobooks
from ..services.sync_plan import scan_books, scan_music

router = APIRouter(prefix="/library", tags=["library"])


@router.get("/music", response_model=list[Track])
def music(path: str = Query(..., description="Local music dir")) -> list[Track]:
    return scan_music(path)


@router.get("/books", response_model=list[Track])
def books(path: str = Query(..., description="Local books dir")) -> list[Track]:
    return scan_books(path)


@router.get("/audiobooks", response_model=list[Audiobook])
def audiobooks(path: str = Query(..., description="Local audiobooks dir")) -> list[Audiobook]:
    """Audiobook library with duration + chapter list per file (P4)."""
    return scan_audiobooks(path)


@router.get("/audiobooks/chapters")
def audiobook_chapters(path: str = Query(..., description="Audiobook file")) -> dict:
    """Chapters + duration for one audiobook file. 404 when missing."""
    if not os.path.isfile(path):
        raise HTTPException(status_code=404, detail="no such audiobook file")
    duration, chapters = audiobook_duration_chapters(path)
    return {"path": path, "filename": os.path.basename(path),
            "duration_s": duration,
            "chapters": [c.model_dump() for c in chapters]}


@router.get("/content")
def library_content(path: str = Query(..., description="Absolute file path")) -> FileResponse:
    """Stream one library file (used by OPDS acquisition links)."""
    if not os.path.isabs(path) or not os.path.isfile(path):
        raise HTTPException(status_code=404, detail="no such library file")
    import mimetypes

    media, _ = mimetypes.guess_type(path)
    return FileResponse(path=path, media_type=media or "application/octet-stream",
                        filename=os.path.basename(path))


@router.get("/opds")
def opds(path: str = Query(..., description="Local books dir")) -> Response:
    """OPDS 1.2 acquisition feed for ebook apps over Wi-Fi (P3)."""
    books = scan_books(path)
    xml = opds_feed(books)
    return Response(content=xml, media_type="application/atom+xml")
