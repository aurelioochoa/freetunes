"""Audiobook scanning + OPDS catalog (pure functions, fully tested)."""
from __future__ import annotations

import os
from urllib.parse import quote
from xml.sax.saxutils import escape

from ..models import Audiobook, AudiobookChapter, Track
from .sync_plan import AUDIOBOOK_EXTS, sha256_file


def audiobook_duration_chapters(path: str) -> tuple[float, list[AudiobookChapter]]:
    """Best-effort duration + chapters via mutagen. Never raises.

    - duration: `audio.info.length` when available, else 0.
    - chapters: MP4 Nero/chap atoms, ID3 CHAP frames, or [] when unknown.
    """
    duration = 0.0
    chapters: list[AudiobookChapter] = []
    try:
        from mutagen import File as MutagenFile

        audio = MutagenFile(path)
        if audio is None:
            return 0.0, []
        try:
            duration = float(getattr(audio.info, "length", 0) or 0)
        except (TypeError, ValueError):
            duration = 0.0
        # MP4/M4B Nero chapters: audio.chapters list of (start_ms, title)
        raw_chapters = getattr(audio, "chapters", None)
        if raw_chapters:
            for i, entry in enumerate(raw_chapters):
                try:
                    if isinstance(entry, (list, tuple)) and len(entry) >= 1:
                        start_ms = float(entry[0])
                        title = str(entry[1]) if len(entry) > 1 else f"Chapter {i + 1}"
                    else:
                        continue
                    chapters.append(AudiobookChapter(
                        title=title or f"Chapter {i + 1}",
                        start_s=round(start_ms / 1000, 3),
                    ))
                except (TypeError, ValueError):
                    continue
        # MP4 chap atom titles sometimes surface as tags.
        if not chapters and hasattr(audio, "tags") and audio.tags:
            try:
                tags = dict(audio.tags)
                # keys like 'chap:0:name' or '\xa9nam' per-chapter are rare;
                # collect any chap:* entries honestly, ignore the rest.
                chap_items = sorted(
                    ((k, v) for k, v in tags.items()
                     if str(k).lower().startswith("chap"))
                )
                for i, (k, v) in enumerate(chap_items[:200]):
                    text = str(v[0] if isinstance(v, (list, tuple)) else v)
                    chapters.append(AudiobookChapter(
                        title=text or f"Chapter {i + 1}", start_s=0))
            except Exception:
                pass
        # ID3 CHAP frames (mp3 audiobooks): mutagen exposes them as 'CHAP:...' keys.
        if not chapters and hasattr(audio, "tags") and audio.tags:
            try:
                keys = list(audio.tags.keys()) if hasattr(audio.tags, "keys") else []
                chap_keys = sorted(k for k in keys if str(k).startswith("CHAP"))
                for i, k in enumerate(chap_keys[:200]):
                    frame = audio.tags[k]
                    title = str(getattr(frame, "sub_frames", "") or k)
                    start_ms = float(getattr(frame, "start_time", 0) or 0)
                    end_ms = getattr(frame, "end_time", None)
                    chapters.append(AudiobookChapter(
                        title=title or f"Chapter {i + 1}",
                        start_s=round(start_ms / 1000, 3),
                        end_s=round(float(end_ms) / 1000, 3) if end_ms else None,
                    ))
            except Exception:
                pass
    except Exception:
        return duration, []
    # Fill end times from next start when missing and duration is known.
    if chapters and duration > 0:
        ordered = sorted(chapters, key=lambda c: c.start_s)
        for i, c in enumerate(ordered):
            if c.end_s is None and i + 1 < len(ordered):
                c.end_s = ordered[i + 1].start_s
            elif c.end_s is None:
                c.end_s = round(duration, 3)
        chapters = ordered
    return round(duration, 3), chapters


def scan_audiobooks(root: str) -> list[Audiobook]:
    """Scan an audiobook folder. Missing dir -> []."""
    out: list[Audiobook] = []
    if not os.path.isdir(root):
        return out
    for dirpath, _, filenames in os.walk(root):
        for fn in sorted(filenames):
            if os.path.splitext(fn)[1].lower() not in AUDIOBOOK_EXTS:
                continue
            full = os.path.join(dirpath, fn)
            try:
                size = os.path.getsize(full)
            except OSError:
                continue
            title = os.path.splitext(fn)[0]
            artist = ""
            try:
                from mutagen import File as MutagenFile

                audio = MutagenFile(full, easy=True)
                if audio is not None:
                    def first(key: str) -> str:
                        v = audio.get(key)
                        return str(v[0]) if v else ""
                    title = first("title") or title
                    artist = first("artist")
            except Exception:
                pass
            duration, chapters = audiobook_duration_chapters(full)
            try:
                digest = sha256_file(full)
            except OSError:
                continue
            out.append(Audiobook(
                path=full, filename=fn, title=title, artist=artist,
                size=size, sha256=digest, duration_s=duration,
                chapters=chapters,
            ))
    return out


def opds_feed(books: list[Track], feed_title: str = "freetunes books",
              feed_id: str = "urn:freetunes:books") -> str:
    """Minimal OPDS 1.2 acquisition feed (Atom XML) for a book list."""
    items: list[str] = []
    for b in books:
        dl = f"/library/content?path={quote(b.path, safe='')}"
        mime = "application/epub+zip" if b.filename.lower().endswith(".epub") else "application/pdf" if b.filename.lower().endswith(".pdf") else "application/octet-stream"
        items.append(
            "  <entry>\n"
            f"    <title>{escape(b.title or b.filename)}</title>\n"
            f"    <id>urn:freetunes:book:{escape(b.sha256 or b.filename)}</id>\n"
            f"    <updated>1970-01-01T00:00:00Z</updated>\n"
            f'    <link rel="http://opds-spec.org/acquisition" href="{escape(dl)}" type="{mime}"/>\n'
            f"    <summary>{escape(b.filename)} · {b.size} bytes</summary>\n"
            "  </entry>"
        )
    return (
        '<?xml version="1.0" encoding="utf-8"?>\n'
        '<feed xmlns="http://www.w3.org/2005/Atom" '
        'xmlns:opds="http://opds-spec.org/2010/catalog">\n'
        f"  <title>{escape(feed_title)}</title>\n"
        f"  <id>{escape(feed_id)}</id>\n"
        "  <updated>1970-01-01T00:00:00Z</updated>\n"
        + ("\n".join(items) + "\n" if items else "")
        + "</feed>\n"
    )
