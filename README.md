![freetunes banner](docs/banner.png)

# freetunes — FOSS web iTunes clone (Finder + Music UI)

[![Python](https://img.shields.io/badge/python-3-blue)](backend/requirements.txt)
[![FastAPI](https://img.shields.io/badge/backend-FastAPI-009688)](backend/app/main.py)
[![React](https://img.shields.io/badge/frontend-React%2018-61dafb)](frontend/package.json)
[![Vite](https://img.shields.io/badge/bundler-Vite%205-646cff)](frontend/package.json)
[![USB](https://img.shields.io/badge/USB-libimobiledevice-lightgrey)](docs/COMPATIBILITY.md)
[![make verify](https://img.shields.io/badge/gate-make%20verify-brightgreen)](Makefile)

Manage iPhone media from your browser — **no iTunes, no Apple account, nothing uploaded**.
freetunes runs on your own computer, with a Finder-inspired React interface
and a local Python daemon for device information, backups, files, photos,
screen previews and diagnostics. It also includes local media libraries,
sync previews and background jobs, an ebook catalog, and audiobook details.

> **Current status:** device detection and the device tools have real backends,
> but standard app File Sharing sync still uses **MockAFC**. Copying into
> VLC, Readest or BookPlayer on a real phone awaits the `RealAFC` adapter.
> The separate **Music app (jailbreak)** target implements SSH + Gremlin
> imports; its automation is tested with stand-in tools and still needs
> end-to-end hardware verification. See [compatibility](docs/COMPATIBILITY.md).

Apple's Music and Books apps do not expose File Sharing. These are the
intended third-party destinations once real AFC sync is connected:

| Library | Plays in | App |
|---|---|---|
| Music | [VLC for iOS](https://github.com/videolan/vlc-ios) | `org.videolan.vlc-ios` |
| Ebooks | [Readest](https://github.com/readest/readest) | File Sharing inbox |
| Audiobooks | [BookPlayer](https://github.com/TortugaPower/BookPlayer) | File Sharing inbox |

## Features

| Area | What you get |
|---|---|
| 🎵 Music (jailbroken iPhone) | **Send to → Music app (jailbreak)**: imports into the stock Music app over SSH + Gremlin, skips songs the phone already has ([details](docs/COMPATIBILITY.md#8-jailbroken-iphones-the-music-app-target)) |
| 🎵 Music / 📚 Books / 🎧 Audiobooks | Library folder → **Preview sync** → select rows → **Sync selected**. Hash comparison, progress, cancel and session history; standard AFC destination is currently mocked |
| 📚 Wi-Fi catalog & 🎧 Chapters | OPDS ebook feed and file downloads; audiobook duration and best-effort embedded chapter lists |
| ⌨️ Navigation & importing | First-run tour, command palette (`Ctrl/Cmd+K`), keyboard shortcuts, notifications and drag-and-drop into local library folders |
| 📱 Device | Live status banner (backend down / no iPhone / untrusted / connected + iOS), specs incl. model number + SIM/network/lock + dual IMEI, storage bar (AFC `FSFreeBytes`, matches Settings), battery + battery health |
| 💾 Backup | Full + incremental via `idevicebackup2`, encryption toggle (passwords/health need it), verify, restore, delete |
| 🗂 Files & 📷 Photos | AFC Finder-style browser; DCIM export + delete; byte-identical duplicate groups |
| 🖥 Screen (3uTools-style) | Preview (USB screenshot polling 1–5 fps) · QuickTime USB (H.264 30–60 fps, no Developer Mode) · HD USB (iOS 27+) · AirPlay via managed `uxplay`. View-only + 📷 screenshot button |
| 🩺 Diagnostics | Retail/refurb check, crash reports (`.ips`, newest first), live `syslog` tail with level filters + keyword guide |
| 🧰 Toolbox & Firmware | Tags, duplicates, ringtone maker (≤ 40 s), format conversion, photo compress, HEIC → JPG · signed-IPSW list only, always dry-run, never flashes |
| 🎨 Appearance | Light / Dark / Automatic, accents, wallpapers, glass intensity, density and reduced motion/transparency. Searchable in-app guide; installable PWA with an offline shell |

## Quickstart

```bash
git clone https://github.com/aurelioochoa/freetunes.git
cd freetunes
make setup       # first time only: backend .venv + frontend deps
make dev         # backend :8000 + UI :5173, both live-reload on save
# open http://127.0.0.1:5173
```

Use Python 3.11+, Node.js 22 and pnpm. For a no-phone demo, run
`make dev FREETUNES_MOCK=1`. Move occupied ports with
`make dev PORT=8100 UI_PORT=5180`.

Docker (single port): `docker build -t freetunes .` then run with host
usbmuxd — see **[docs/INSTALL.md](docs/INSTALL.md)** for Docker, PWA/offline
and Linux USB setup.

1. Plug in your iPhone, unlock it, tap **Trust**.
2. Install VLC / Readest / BookPlayer on the phone (open each once).
3. Pick **Music / Books / Audiobooks** and set the library folder. Preview
   and selection are usable today; standard File Sharing jobs simulate
   copying until the real adapter is implemented.

## Screenshots

Captured from the running app in mock mode with sample library files and
a demo device fixture. Device and diagnostic values are demo data.

### Music library and sync preview

![Music library with selected files and sync preview](docs/screenshots/music.png)

### Device information

![Device overview with storage, battery and device details](docs/screenshots/device.png)

### Diagnostics

![Diagnostics overview and crash report filters](docs/screenshots/diagnostics.png)

### Appearance and settings

![Settings with theme, accent and wallpaper controls](docs/screenshots/settings.png)

Need the plain-language version? Read **[docs/USER_GUIDE.md](docs/USER_GUIDE.md)**
(with jargon glossary). Contributing? See **[docs/DEVELOPER.md](docs/DEVELOPER.md)**
and **[docs/SYNC_MODEL.md](docs/SYNC_MODEL.md)**. Will it work with your
iPhone/iOS? See **[docs/COMPATIBILITY.md](docs/COMPATIBILITY.md)** — the honest,
sourced support list (libimobiledevice 1.4.0+ / git needed for iOS 17+).

## How it works

```
[iPhone USB] <-> [FastAPI daemon :8000, backend/] <-> [Vite + React SPA :5173, frontend/]
```

Browsers can't speak usbmuxd/AFC, so all USB work lives in the local Python
daemon; the SPA only talks HTTP to it. `FREETUNES_MOCK=1` forces an in-memory
AFC for UI work without a phone (`make dev FREETUNES_MOCK=1`).

## Layout

- `backend/` — FastAPI daemon on `http://127.0.0.1:8000` (USB/AFC, backup, screen, diagnostics)
- `frontend/` — Vite + React Finder-style UI on `http://127.0.0.1:5173`
- `shared/openapi-types.ts` — shared API shapes
- `scripts/dev.sh` — dev runner (tagged `[backend]` / `[frontend]` logs, no orphaned daemons)
- `docs/` — installation, user/developer guides, compatibility, diagnostics, sync model and screenshots

## API

<details>
<summary>Endpoints (click to expand)</summary>

- `GET /health`, `GET /devices`, `GET /apps`, `GET /apps/{bundle}/files`
- `GET /library/music?path=…`, `GET /library/books?path=…`
- `GET /library/audiobooks?path=…`, `GET /library/audiobooks/chapters?path=…`
- `GET /library/opds?path=…`, `GET /library/content?path=…`
- `POST /sync/preview`, `POST /sync/run` `{app_bundle_id, music_dir, mirror_delete, dry_run, only, exclude}`
- `POST /sync/jobs`, `GET /sync/jobs`, `GET /sync/jobs/{id}`, `POST /sync/jobs/{id}/cancel`
- `GET /native/status`, `POST /native/install` `{confirm: true}` (jailbreak Music target)
- `GET /backup/{udid}`, `POST /backup/{udid}`, `GET /backup/{udid}/files`, `POST /backup/{udid}/encryption`, `POST /backup/{udid}/restore` (idevicebackup2; mock-safe stub when tool missing)
- `GET /files/browse?udid=&path=/`, `GET /photos?udid=`, `GET /photos/duplicates?udid=`, `DELETE /photos?udid=&path=/DCIM/….JPG`, `GET /storage/breakdown?udid=`
- `GET /diagnostics/verification|crashes|syslog?udid=` (logs & crash reports — see [docs/DIAGNOSTICS.md](docs/DIAGNOSTICS.md))
- `POST /tools/tags`, `GET /tools/duplicates?path=`, `POST /tools/ringtone|convert|compress-photo|heic-to-jpg`
- `POST /tools/stage?dest_dir=…` (multipart file drop into a local library)
- `GET /firmware/signed?product=iPhone14,5`, `POST /flash/dry-run` (signed-only, never flashes)
- `GET /screen/status|shot|stream`, `POST /screen/hd/start|stop`, `GET /screen/valeria`, `POST /screen/valeria/start|stop|install|usbmux-setup`, `POST /screen/airplay/start|stop` (3uTools-style realtime screen: HD HEVC over USB via pymobiledevice3, QuickTime-USB Valeria H.264 30–60 fps with no Developer Mode, MJPEG preview fallback, managed uxplay AirPlay; Linux USB setup via `make setup-valeria-linux`)
- `POST /screen/setup/reveal-developer-mode|enable-developer-mode|mount-ddi` (the iOS 17–26 prerequisites, driven from the Screen tab and the device page)

</details>

## Tests

```bash
make test        # backend pytest suite
make check       # pytest + lint (ruff, prettier --check) + frontend typecheck
make verify      # check + production build (the full gate)
make build       # frontend dist only
make fmt         # ruff --fix + prettier --write (fixes what lint reports)
make coverage    # pytest with a line-coverage report for backend/app
```

CI (`.github/workflows/ci.yml`) runs build, `make check` and `make coverage`
on every push to `main` and every pull request.

UI design is guarded by static contract tests in `backend/tests/`
(`test_header_design.py`, `test_hig.py`, `test_polish.py`): **tests first** —
add/adjust the contract, watch it fail, then implement.

## Safety notes

- **Preview does not copy or delete media.** Sync can replace changed files;
  deleting remote-only files requires mirror mode. The jailbreak Music
  target never deletes songs.
- Keep the daemon local. Wi-Fi OPDS access is an explicit LAN setup and the
  API has no authentication; see [installation](docs/INSTALL.md#wi-fi-opds).
- Back up (Backup tab) before anything destructive; encrypt to include
  passwords and health data.
- Only copy files you own or that are freely licensed. DRM-protected store
  purchases won't play in VLC/Readest/BookPlayer.

## Sources

Built on open source — full list with licenses in the app footer
(`frontend/src/sources.ts`):

[VLC for iOS](https://github.com/videolan/vlc-ios) ·
[Readest](https://github.com/readest/readest) ·
[BookPlayer](https://github.com/TortugaPower/BookPlayer) ·
[libimobiledevice](https://github.com/libimobiledevice/libimobiledevice) ·
[ifuse](https://github.com/libimobiledevice/ifuse) ·
pymobiledevice3 · uxplay · device art: Rafael Fernandez (CC BY-SA 4.0, see `docs/COMPATIBILITY.md` §2)

Interaction patterns adapted from Bencho retain their
[MIT attribution](frontend/BENCHO-LICENSE.txt).

## Roadmap

- Connect and validate the real AFC File Sharing adapter.
- Verify automated jailbreak Music imports on hardware.
- Add transcode-on-push and optional AudiobookShelf/Jellyfin imports.
- Native `.deb` / Flatpak packaging; Docker is available now.
