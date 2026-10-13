# Install & run freetunes

freetunes runs entirely on your computer: FastAPI daemon `:8000` (USB/AFC,
backup, screen) + Vite React UI `:5173` in development. Docker serves both
on `:8000`; after building locally the daemon also serves the UI at `/`.

Standard File Sharing sync is still simulated with MockAFC. Device tools
and the separate SSH jailbreak Music target have implemented backends;
see [COMPATIBILITY.md](COMPATIBILITY.md) for verification limits.

## Native (Linux)

Install Python 3.11+ with venv support, Node.js 22, pnpm and GNU Make.
CI uses Python 3.12, Node.js 22 and pnpm 11. Clone the repository, then:

```bash
git clone https://github.com/aurelioochoa/freetunes.git
cd freetunes
make setup       # backend .venv + frontend deps (first time only)
make dev         # :8000 + :5173, live reload; open http://127.0.0.1:5173
make build       # build first: distribution tests need frontend/dist
make verify      # pytest + lint + tsc + production build
make run         # serve production build: API :8000, UI preview :5173
```

After `make build`, the UI is also available at `http://127.0.0.1:8000`
when the daemon runs. To serve just the production API and UI on one port:

```bash
backend/.venv/bin/uvicorn backend.app.main:app --host 127.0.0.1 --port 8000
```

For a demo without a phone: `make dev FREETUNES_MOCK=1`. If a port is
occupied: `make dev PORT=8100 UI_PORT=5180`; the development proxy follows
the backend port.

USB prerequisites: `libimobiledevice` + `usbmuxd` + `ifuse`.
Optional tools include `idevicebackup2` for backups, `ffmpeg` for media
conversion, `exiftool` for photo metadata, and `uxplay` plus Avahi for AirPlay.
iOS 17+ needs libimobiledevice 1.4.0+ (or git). QuickTime USB mirroring on
Linux needs the one-time fork setup: `make setup-valeria-linux`
(`scripts/setup-valeria-linux.sh`, needs sudo).

Jailbroken iPhone (optional): the **Music app (jailbreak)** target also needs
`iproxy` (libimobiledevice) and the OpenSSH client (`ssh`, `scp`) on the
computer, plus OpenSSH on the phone. Set `FREETUNES_JB_PASSWORD` if the phone's
root password is not the default `alpine`.

Plug in → unlock → tap **Trust** → install VLC / Readest / BookPlayer on
the phone (open each once) → Pick Music/Books/Audiobooks → Preview → Sync.

## Docker (single port :8000)

The image builds the UI and serves it from the API (`GET /` → `frontend/dist`).

```bash
docker build -t freetunes .
docker run --rm \
  --network host -v /var/run/usbmuxd:/var/run/usbmuxd \
  -v "$HOME/freetunes-backups:/root/freetunes-backups" \
  -v "$HOME/Music:/library/music:ro" \
  freetunes
# open http://127.0.0.1:8000
```

Notes:

- This example uses Linux host networking and shares the host usbmuxd socket.
  Port publishing (`-p`) is unnecessary with `--network host`.
- Set the app's Music library folder to `/library/music`, the path inside
  the container. Mount other libraries as needed. This read-only mount
  permits scans but does not permit drag-and-drop writes or tag editing.
- Backups stay on the host via the volume above.
- The container daemon binds to `0.0.0.0`; with host networking its API is
  reachable on host interfaces. Use a trusted network and restrict access.
- The image does not install QuickTime forks, an AirPlay receiver, `iproxy`
  or OpenSSH clients. Use the native setup for those optional features.
- `FREETUNES_MOCK=1` runs without a phone (UI work only):
  `docker run -e FREETUNES_MOCK=1 -p 8000:8000 freetunes`.

## PWA / offline

The UI ships a manifest + service worker (`frontend/public/`):

- Installable: `manifest.webmanifest` (192/512 PNG + maskable) + `sw.js`.
- Offline shell: `/`, `/index.html`, manifest and favicon are pre-cached;
  successfully fetched UI assets and icons are cached on demand. Every
  `/sync|/devices|/apps|/backup|/files|/photos|/diagnostics|/tools|/screen|/firmware|/flash|/storage|/library|/native|/health`
  request always hits the network — USB data is never cached.
- After `make build`, `frontend/dist` contains the icons + worker.
- The service worker registers only in production. Open the built app
  while online first; install it from a browser that supports PWAs on
  localhost or HTTPS. The offline shell does not provide offline USB work.

## Wi-Fi OPDS

The default localhost address is only reachable on the computer itself.
To let an ebook app read the catalog on the same trusted LAN, build the UI
and start the combined server with a reachable bind address:

```bash
backend/.venv/bin/uvicorn backend.app.main:app --host 0.0.0.0 --port 8000
```

Open `http://<computer-LAN-IP>:8000` in your computer's browser, set the
Books folder, and use **Copy OPDS URL**. Add that URL to the ebook app on
the phone. Both devices must reach each other and the firewall must allow
port 8000. If you copied from a localhost page, replace `127.0.0.1` or
`localhost` in the URL with the computer's LAN IP.

The API has no authentication and accepts local file paths and operations.
Bind to localhost for normal USB use; do not expose it to the internet.
An HTTP LAN page can serve OPDS even when browser clipboard/PWA features
require a secure context; copy the displayed catalog path manually if needed.

## Packaging sketch (.deb / Flatpak)

No native package yet. The portable path is Docker above. A future `.deb`
would: install `backend/` to `/opt/freetunes`, `frontend/dist` next to it,
ship a systemd user unit (`freetunes.service` → `uvicorn backend.app.main:app`),
and depend on `libimobiledevice-utils usbmuxd ffmpeg exiftool`.

## Compatibility

See [COMPATIBILITY.md](COMPATIBILITY.md) for the iPhone/iOS support list and
[USER_GUIDE.md](USER_GUIDE.md) for the plain-language walkthrough.
