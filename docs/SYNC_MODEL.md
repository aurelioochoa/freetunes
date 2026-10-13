# freetunes sync model

## In one sentence

freetunes copies files into third-party apps' File Sharing folders over AFC;
it never writes Apple's own Music/Books databases (that door is locked).
The one exception is a **jailbroken** iPhone, where the stock Music app can be
targeted through Gremlin (see "Native Music target" below) - still never by
editing the database ourselves.

## File Sharing preview

The plan calculation is a pure function; producing a preview reads local
files and the destination. The current AFC adapter is `MockAFC`;
`RealAFC` has not been implemented.

`POST /sync/preview {app_bundle_id, music_dir, mirror_delete}`:

1. Scan local dir (`mutagen` tags for audio; filename titles for books).
2. Hash every file (SHA-256).
3. `list_docs(bundle_id)` → `{filename: sha256}` from the device.
4. Diff (`backend/app/services/sync_plan.py::plan_sync`):
   - remote hash missing → `push` (`new`)
   - hash differs → `push` (`changed`)
   - hash equal → `skip` (`identical`)
   - remote-only + `mirror_delete` → `delete` (`absent locally`)

`POST /sync/run` executes the plan through the selected target (or returns
a dry-run). It can replace a same-name file whose hash changed.

## Selection, jobs and cancellation

- `only` is an optional non-empty filename allow-list; `exclude` is a
  block-list. Exclusions win and apply to both pushes and mirror deletes.
- `POST /sync/jobs` accepts the same destination, folder, mirror and
  selection settings and starts a background worker. It executes a sync;
  `dry_run` applies only to `/sync/run`.
- `GET /sync/jobs/{id}` reports status, total/done, current file, results
  and an error if present. The UI polls every 500 ms.
- `POST /sync/jobs/{id}/cancel` requests cancellation between files. It
  leaves completed work in place and does not interrupt an in-flight transfer.
- `GET /sync/jobs` lists active and recent jobs. At most 30 records are
  retained in memory; restarting the daemon clears them. There is no resume
  support or coordination between multiple backend processes.
- `POST /tools/stage?dest_dir=…` saves dropped files to an absolute local
  library path, overwriting matching names. The UI previews again after
  staging; it does not automatically copy to the phone.

## App mapping

| freetunes view | Bundle ID | Content |
|---|---|---|
| Music | `org.videolan.vlc-ios` | mp3/m4a/m4b/flac/opus/ogg/wav/aac |
| Books | `com.readest.readest` | epub/pdf/mobi/azw3/fb2/txt/cbz |
| Audiobooks | `com.tortugapower.BookPlayer` | m4b/m4a/mp3/opus/ogg |

Bundle IDs are discovered at runtime (`GET /apps`); the table is the
preferred default only. Current standard app discovery also comes from
MockAFC. `scan_for_target` uses the destination bundle ID to pick a scanner;
paths are recursive but the remote filename is the basename, so keep
filenames unique across nested folders. Playlist generation and ZIP import
are not implemented.

## OPDS and audiobook metadata

`GET /library/opds?path=…` returns an OPDS 1.2 Atom acquisition feed.
Acquisition links use `GET /library/content?path=…` to stream the original
local file. LAN setup is documented in [INSTALL.md](INSTALL.md#wi-fi-opds);
these routes are independent of AFC.

`GET /library/audiobooks?path=…` scans audiobook files with best-effort
duration and chapter metadata. `GET /library/audiobooks/chapters?path=…`
reads a single file. Unknown metadata is represented by zero duration or
an empty chapter list; the UI labels it as unavailable.

## Native Music target (jailbroken iPhones)

`app_bundle_id = "ios.native.music"` (`/apps` lists it only when the phone
answers SSH). Router and jobs go through `services/sync_targets.py`
(`AfcTarget` / `NativeTarget`), so preview, run, background jobs, cancel and
history behave exactly like the File Sharing targets.

- **Transport** (`services/native_music.py`): `iproxy` USB tunnel + the system
  `ssh`/`scp` (one shared control connection per job, password via
  `SSH_ASKPASS`, never in argv or logs).
- **Diff**: file hashes cannot be compared (imported songs are renamed by iOS),
  so the phone's `MediaLibrary.sqlitedb` (+ `-wal`/`-shm`) is pulled read-only
  and matched on normalised **title + album** (`media_type = 8`). Matches
  become `skip` / `identical`; the rest `push`. Non-`.mp3/.m4a/.aac` files are
  listed as skipped with the reason.
- **Push** per song: upload to `/var/mobile/Media/Downloads/freetunes-import/`
  under an ASCII-safe name, run `/usr/local/bin/gimport <file>`, require
  `gremlinImportWasSuccessful` in its output, always delete the staged copy.
- **No deletes**: `mirror_delete` is ignored for this target.
- **Setup**: `POST /native/install {"confirm": true}` installs the two Gremlin
  `.deb`s from the BigBoss repo. The repo is plain HTTP, so each file is
  refused unless its SHA-256 matches the pinned value.

### Why not write the library database directly?

Tried first, does not work. Every `item_extra` row carries an `integrity`
blob computed by `ML3TrackIntegrityCompute(item_pid, media_type, location,
file_size)` inside Apple's library code. Rows without a valid blob list
normally but fail on play with `Invalid media item` in the syslog. Only the
system's own importer can produce that value, hence Gremlin.

## Roadmap

- Implement and verify real AFC File Sharing transfers and app discovery.
- Verify the automated native Music target on a jailbroken phone.
- Add transcode-on-push and optional AudiobookShelf/Jellyfin imports.
