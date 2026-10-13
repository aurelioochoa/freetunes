"""UX polish batch 2: drop staging, palette, onboarding, PWA, badges."""
import os

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
SRC = os.path.join(ROOT, "frontend", "src")
PUBLIC = os.path.join(ROOT, "frontend", "public")


def _read(*parts: str) -> str:
    with open(os.path.join(SRC, *parts)) as f:
        return f.read()


def test_stage_endpoint_wired():
    with open(os.path.join(ROOT, "backend", "app", "routers", "toolbox.py")) as f:
        router = f.read()
    assert '"/stage"' in router, "POST /tools/stage must exist for drag-drop"
    api = _read("api.ts")
    assert "stageToLibrary" in api
    app = _read("App.tsx")
    assert "stageDropped" in app and "ft-drop-overlay" in app


def test_palette_and_shortcuts():
    assert os.path.isfile(os.path.join(SRC, "components", "CommandPalette.tsx"))
    app = _read("App.tsx")
    assert "CommandPalette" in app and "paletteOpen" in app
    assert "Ctrl+K" in app or "Cmd" in app or "metaKey" in app
    assert 'aria-sort' in _read("components", "SyncTable.tsx"), \
        "sortable columns must announce sort direction"
    assert 'aria-rowcount' in _read("components", "SyncTable.tsx")


def test_onboarding_wizard():
    assert os.path.isfile(os.path.join(SRC, "components", "OnboardingWizard.tsx"))
    app = _read("App.tsx")
    assert "OnboardingWizard" in app and "showOnboard" in app
    css = _read("apple.css")
    assert ".ft-onboard" in css and ".ft-palette" in css


def test_sidebar_badges_remember_each_library():
    app = _read("App.tsx")
    assert "pushCounts" in app, "badges must persist per library, not just the open tab"


def test_pwa_shell():
    assert os.path.isfile(os.path.join(PUBLIC, "manifest.webmanifest"))
    assert os.path.isfile(os.path.join(PUBLIC, "sw.js"))
    with open(os.path.join(ROOT, "frontend", "index.html")) as f:
        html = f.read()
    assert "manifest.webmanifest" in html
    main = _read("main.tsx")
    assert "serviceWorker" in main and "sw.js" in main
    sw = open(os.path.join(PUBLIC, "sw.js")).read()
    assert "/sync" in sw, "service worker must never cache API traffic"


def test_density_compact_rule_matches_catalog():
    css = _read("apple.css")
    devices = _read("devices.ts")
    assert "'comfortable' | 'compact'" in devices
    assert '[data-density="compact"]' in css or "[data-density='compact']" in css


def test_onboarding_dialog_is_keyboard_reachable():
    # aria-modal hides the page behind it, so the dialog must take focus
    # on open and close on Escape like the command palette does.
    wizard = _read("components", "OnboardingWizard.tsx")
    assert "tabIndex={-1}" in wizard and ".focus()" in wizard
    assert "'Escape'" in wizard


def test_bencho_interactions_are_wired():
    components = os.path.join(SRC, "components")
    for name in (
        "CommandBar.tsx",
        "SlideToConfirm.tsx",
        "ReorderChecklist.tsx",
        "ProgressTicks.tsx",
        "NotificationStack.tsx",
    ):
        assert os.path.isfile(os.path.join(components, name)), name
    app = _read("App.tsx")
    assert "CommandBar" in app and "ProgressTicks" in app and "NotificationStack" in app
    assert "SlideToConfirm" in _read("components", "BackupView.tsx")
    assert "ReorderChecklist" in _read("components", "ScreenView.tsx")
    assert "framer-motion" in _read("..", "package.json")
    assert "lucide-react" in _read("..", "package.json")
