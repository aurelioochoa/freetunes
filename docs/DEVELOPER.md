# freetunes developer guide

## Architecture

```
[iPhone USB] <-> [FastAPI daemon :8000, backend/] <-> [Vite+React SPA :5173, frontend/]
```

Browsers cannot speak usbmuxd/AFC, so all USB work lives in the local Python
daemon. The SPA only talks HTTP to it. `make dev` defaults to
`FREETUNES_MOCK=0` for real device probes; `FREETUNES_MOCK=1` selects demo
tool data and empty device enumeration. Standard File Sharing sync is still mocked independently:
`get_afc()` defaults to `MockAFC`, and `RealAFC` is an explicit stub in
`backend/app/services/afc.py`. Turning off mock mode does not enable real
File Sharing transfers.

Sync destinations sit behind `backend/app/services/sync_targets.py`
(`AfcTarget`, `NativeTarget`); `routers/sync.py` and `sync_jobs.py` only call
`plan / push / delete / close`. The jailbreak Music target lives in
`services/native_music.py` and is tested with stand-in `iproxy`/`ssh`/`scp`
executables (`tests/test_native_music.py`) - no phone needed.

`sync_plan.scan_for_target` selects music, ebook or BookPlayer audio files
for both synchronous routes and background workers. `sync_jobs.py` runs
workers in daemon threads, keeps up to 30 job records in memory and checks
cancellation between files. Use one backend worker: jobs/history are not
shared across processes or persisted across restarts.

`library_extras.py` implements audiobook metadata and an OPDS acquisition
feed. `POST /tools/stage` streams multipart uploads into a host library;
files are capped at 500 MB each and same-name files are overwritten.

## Commands (`make`)

| Target | What |
|---|---|
| `make setup` | venv + JS deps (approves esbuild build) |
| `make dev` / `dev-backend` / `dev-frontend` | run daemons |
| `make test` | backend pytest (includes UI contract tests) |
| `make build` / `typecheck` | vite build / tsc |
| `make check` | test + lint + tsc (the fast gate) |
| `make verify` | check + build |
| `make fmt` / `lint` | ruff --fix + prettier --write / check-only |
| `make coverage` | pytest with a coverage report for `backend/app` |
| `make clean` | remove artifacts |
| `make docker-build` | build the combined API + UI image |

Ports: `make dev` uses `:8000` for the daemon and `:5173` for the UI. If
`:8000` is already taken (another local stack, a container), move the
daemon — the vite dev-server proxy and the URL shown in Settings follow it
automatically:

```bash
make dev PORT=8100          # daemon :8100, UI still :5173
make dev PORT=8100 UI_PORT=5180
```

Build before running the checks on a fresh checkout: `make build`, then
`make verify`. The distribution test checks that `frontend/dist` exists
and is served by `create_app()`. CI follows that order, then runs coverage.
The test configuration forces mock mode so tests do not operate on a phone.

## Contract tests

The contract tests read frontend source as text, so their regexes must
tolerate Prettier's output (single quotes, trailing commas, wrapped
objects). Run `make fmt` before writing a new one, and match on
formatted code.

UI design is guarded by static contract tests in `backend/tests/`:

- `test_header_design.py` / `test_device_ui.py` — device header and artwork wiring
- `test_hig.py` — Apple HIG patterns (floating chrome, collapsible sidebar,
  badges, inset selection, focus, empty state)
- `test_polish.py` — themes, animation, model catalog, copy, icons, sources, docs

Rule: **tests first**. Add/adjust the contract, watch it fail, then implement.

## Frontend conventions

- `src/api.ts` mirrors `backend/app/models.py`; `shared/openapi-types.ts` is the
  hand-kept shared copy.
- `src/devices.ts` — iPhone model catalog + theme/accent catalogs.
- `src/sources.ts` — upstream repositories and this project's GitHub link
  rendered in the Documentation tab.
- Theming: `:root` tokens + `prefers-color-scheme`; explicit overrides via
  `document.documentElement.dataset.theme = light|dark` and
  `dataset.accent`. Choices persist in localStorage.
- Motion: `@keyframes ft-fade-up` / `ft-pop`, always under
  `prefers-reduced-motion: reduce` guard.
- `LibraryExtras.tsx` — OPDS URL and audiobook details; command palette,
  onboarding, notifications and confirmation controls live in separate components.
- `frontend/public/sw.js` — production-only offline shell. Backend prefixes,
  including `/native`, bypass caching. USB operations require a running daemon.
- `frontend/BENCHO-LICENSE.txt` retains attribution for adapted interaction patterns.

## Diagnostics backend (`backend/app/services/diagnostics.py`)

User-facing behavior is documented in [DIAGNOSTICS.md](DIAGNOSTICS.md).
Implementation notes that will bite you:

- `idevicesyslog` (1.4.0) has **no `-n LINES` flag** (`-n` = `--network`):
  run the plain relay and let the timeout stop it. `SubprocessRunner` keeps
  the partial capture on `TimeoutExpired` (success iff stdout non-empty), and
  `syslog()` tails/filters that window.
- `idevicecrashreport` must pass **`-k/--keep`** — without it, reading crash
  reports deletes them off the phone.
- The health gate counts only *actionable* errors (`BENIGN_NOISE_HINTS`
  excludes constant kernel spam like IOSurface `decode: mismatch`).

## Documentation tab (`src/components/DocsView.tsx`)

The Documentation tab is the user guide bundled as a static view (offline,
searchable, never drifts from the UI). Convention: **one section per app
tab**. Adding a tab means adding, in this order:

1. Contract tokens in `backend/tests/test_docs_settings.py`
   (`test_docs_view_covers_every_tab` + search index) — watch them fail.
2. A `SECTIONS` entry (id, title, search blurb, icon) + search `hay` entry +
   card in `DocsView.tsx`, plus a glossary row if you introduced jargon.
3. A matching plain-language section in `docs/USER_GUIDE.md` (the tab claims
   to *be* the guide, so the two must stay in sync).

## Adding a new iPhone model

1. Export a device render to `frontend/public/iphone-<name>.png` (>5 KB, portrait PNG).
2. Append an entry to `DEVICE_MODELS` in `src/devices.ts`.
3. `make verify` — `test_device_art_per_model` covers the wiring.
