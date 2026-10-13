import { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, MotionConfig, motion } from 'framer-motion';
import { PanelLeft, RefreshCw } from 'lucide-react';
import './apple.css';
import { watchSystemFavicon } from './favicon';
import {
  api,
  NATIVE_MUSIC_ID,
  type AppInfo,
  type Device,
  type SyncItem,
  type SyncJob,
  type SyncPreview,
} from './api';
import {
  DEVICE_MODELS,
  type AccentName,
  type BackgroundName,
  type DensityName,
  type GlassName,
  type ThemeName,
} from './devices';
import Sidebar from './components/Sidebar';
import DeviceHeader from './components/DeviceHeader';
import DevicePanel from './components/DevicePanel';
import GlassSelect from './components/GlassSelect';
import SyncTable from './components/SyncTable';
import CommandBar from './components/CommandBar';
import CommandPalette from './components/CommandPalette';
import NotificationStack, { type ToastKind } from './components/NotificationStack';
import ProgressTicks from './components/ProgressTicks';
import OnboardingWizard, { dismissOnboarding, shouldShowOnboarding } from './components/OnboardingWizard';
import BackupView from './components/BackupView';
import { FilesView, PhotosView } from './components/MediaViews';
import DiagnosticsView from './components/DiagnosticsView';
import ScreenView from './components/ScreenView';
import ToolboxView from './components/ToolboxView';
import FirmwareView from './components/FirmwareView';
import DocsView from './components/DocsView';
import SettingsView from './components/SettingsView';
import MatrixRain from './components/MatrixRain';
import RainWindow from './components/RainWindow';
import { AudiobookPanel, OpdsPanel } from './components/LibraryExtras';

const FALLBACK_APPS: AppInfo[] = [
  { bundle_id: 'org.videolan.vlc-ios', name: 'VLC', file_sharing: true, installed: true },
  { bundle_id: 'com.readest.readest', name: 'Readest', file_sharing: true, installed: true },
  { bundle_id: 'com.tortugapower.BookPlayer', name: 'BookPlayer', file_sharing: true, installed: true },
];

const VIEW_APP: Record<string, string> = {
  device: '',
  music: 'org.videolan.vlc-ios',
  books: 'com.readest.readest',
  audiobooks: 'com.tortugapower.BookPlayer',
  photos: '',
  screen: '',
  files: '',
  backup: '',
  diagnostics: '',
  toolbox: '',
  firmware: '',
  docs: '',
  settings: '',
};

const VIEW_LABEL: Record<string, string> = {
  device: 'Your iPhone at a glance — specs, storage, battery',
  music: 'Music goes into the VLC app',
  books: 'Books go into the Readest app',
  audiobooks: 'Audiobooks go into the BookPlayer app',
  photos: 'Photos on the iPhone (DCIM) — export works, import is best-effort',
  screen: 'Live iPhone screen — 3uTools-style realtime view, HD over USB or AirPlay',
  files: 'Browse files on the iPhone over AFC',
  backup: 'Back up the whole iPhone with idevicebackup2',
  diagnostics: 'Verification, crash reports and device log',
  toolbox: 'Local tools: tags, duplicates, ringtones, conversion',
  firmware: 'Signed firmware only — dry-run, nothing flashes yet',
  docs: 'The user guide — built in, works offline',
  settings: 'Every preference in one place — appearance, folders, sync defaults',
};

function stored<T extends string>(key: string, fallback: T): T {
  try {
    return (localStorage.getItem(key) as T) ?? fallback;
  } catch {
    return fallback;
  }
}

export default function App() {
  const [view, setView] = useState(() => (window.location.hash || '').replace('#/', '') || 'music');
  const [sidebarOpen, setSidebarOpen] = useState(() => window.innerWidth > 900);
  const [theme, setTheme] = useState<ThemeName>(() => stored('freetunes-theme', 'system'));
  const [accent, setAccent] = useState<AccentName>(() => stored('freetunes-accent', 'blue'));
  const [background, setBackground] = useState<BackgroundName>(() =>
    stored('freetunes-background', 'aurora')
  );
  const [glass, setGlass] = useState<GlassName>(() => stored('freetunes-glass', 'balanced'));
  const [density, setDensity] = useState<DensityName>(() => stored('freetunes-density', 'comfortable'));
  const [reduceMotion, setReduceMotion] = useState(() => {
    try {
      return localStorage.getItem('freetunes-reduce-motion') === '1';
    } catch {
      return false;
    }
  });
  const [reduceTransparency, setReduceTransparency] = useState(() => {
    try {
      return localStorage.getItem('freetunes-reduce-transparency') === '1';
    } catch {
      return false;
    }
  });
  const [modelId, setModelId] = useState<string>(() => stored('freetunes-model', 'iphone-15'));
  const [modelManual, setModelManual] = useState(() => {
    try {
      return localStorage.getItem('freetunes-model-auto') === '0';
    } catch {
      return false;
    }
  });
  const [devices, setDevices] = useState<Device[]>([]);
  const [backendUp, setBackendUp] = useState<boolean | null>(null);
  const [apps, setApps] = useState<AppInfo[]>(FALLBACK_APPS);
  const [musicDir, setMusicDir] = useState<string>(() =>
    stored('freetunes-music-dir', '/home/aurelio/Music')
  );
  const [booksDir, setBooksDir] = useState<string>(() =>
    stored('freetunes-books-dir', '/home/aurelio/Music')
  );
  const [audiobooksDir, setAudiobooksDir] = useState<string>(() =>
    stored('freetunes-audiobooks-dir', '/home/aurelio/Music')
  );
  const [mirrorDelete, setMirrorDelete] = useState(() => {
    try {
      return localStorage.getItem('freetunes-mirror-delete') === '1';
    } catch {
      return false;
    }
  });
  const [query, setQuery] = useState('');
  const [musicTarget, setMusicTarget] = useState<string>(() =>
    stored('freetunes-music-target', 'org.videolan.vlc-ios')
  );
  const [installingNative, setInstallingNative] = useState(false);
  const [preview, setPreview] = useState<SyncPreview | null>(null);
  const [busy, setBusy] = useState(false);
  const [pairing, setPairing] = useState(false);
  const [excluded, setExcluded] = useState<Set<string>>(new Set());
  const [job, setJob] = useState<SyncJob | null>(null);
  const [history, setHistory] = useState<SyncJob[]>([]);
  const [toasts, setToasts] = useState<{ id: number; text: string; kind: ToastKind }[]>([]);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [showOnboard, setShowOnboard] = useState(() => shouldShowOnboarding());
  const [dragOver, setDragOver] = useState(false);
  const [pushCounts, setPushCounts] = useState<Record<string, number>>({});
  const pollRef = useRef<number | null>(null);
  const toastId = useRef(1);
  const dragDepth = useRef(0);
  const refreshPending = useRef(false);
  const [refreshing, setRefreshing] = useState(false);

  // Jailbroken iPhones offer their own Music app as a second Music target.
  const nativeApp = apps.find((a) => a.bundle_id === NATIVE_MUSIC_ID);
  const useNative = view === 'music' && !!nativeApp && musicTarget === NATIVE_MUSIC_ID;
  const target = useNative ? NATIVE_MUSIC_ID : VIEW_APP[view] || '—';
  const nativeNeedsGremlin = useNative && nativeApp?.installed === false;
  const viewLabel = useNative
    ? "Music goes into the iPhone's own Music app (jailbreak)"
    : (VIEW_LABEL[view] ?? 'Pick a section on the left');
  const appName = apps.find((a) => a.bundle_id === target)?.name ?? '';
  const model = DEVICE_MODELS.find((m) => m.id === modelId) ?? DEVICE_MODELS[0];
  const isSyncView = view === 'music' || view === 'books' || view === 'audiobooks';

  function changeView(v: string) {
    setView(v);
    window.location.hash = `#/${v}`;
    setExcluded(new Set());
    setJob(null);
  }

  function pushToast(text: string, kind: ToastKind = 'info') {
    const id = toastId.current++;
    setToasts((t) => [...t, { id, text, kind }].slice(-4));
    window.setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 6000);
  }

  function dismissToast(id: number) {
    setToasts((t) => t.filter((x) => x.id !== id));
  }

  function toggleExclude(filename: string) {
    setExcluded((prev) => {
      const next = new Set(prev);
      if (next.has(filename)) next.delete(filename);
      else next.add(filename);
      return next;
    });
  }

  function toggleAllExclude(exclude: boolean) {
    if (!preview) return;
    if (!exclude) setExcluded(new Set());
    else
      setExcluded(
        new Set([...preview.to_push.map((r) => r.filename), ...preview.to_delete.map((r) => r.filename)])
      );
  }

  useEffect(() => {
    const root = document.documentElement;
    if (theme === 'system') root.removeAttribute('data-theme');
    else root.setAttribute('data-theme', theme);
    root.setAttribute('data-accent', accent);
    root.setAttribute('data-background', background);
    root.setAttribute('data-glass', glass);
    root.setAttribute('data-density', density);
    if (reduceMotion) root.setAttribute('data-reduce-motion', '1');
    else root.removeAttribute('data-reduce-motion');
    if (reduceTransparency) root.setAttribute('data-reduce-transparency', '1');
    else root.removeAttribute('data-reduce-transparency');
    try {
      localStorage.setItem('freetunes-theme', theme);
      localStorage.setItem('freetunes-accent', accent);
      localStorage.setItem('freetunes-background', background);
      localStorage.setItem('freetunes-glass', glass);
      localStorage.setItem('freetunes-density', density);
      localStorage.setItem('freetunes-reduce-motion', reduceMotion ? '1' : '0');
      localStorage.setItem('freetunes-reduce-transparency', reduceTransparency ? '1' : '0');
      localStorage.setItem('freetunes-model', modelId);
      localStorage.setItem('freetunes-model-auto', modelManual ? '0' : '1');
      localStorage.setItem('freetunes-music-dir', musicDir);
      localStorage.setItem('freetunes-books-dir', booksDir);
      localStorage.setItem('freetunes-audiobooks-dir', audiobooksDir);
      localStorage.setItem('freetunes-mirror-delete', mirrorDelete ? '1' : '0');
      localStorage.setItem('freetunes-music-target', musicTarget);
    } catch {
      /* private mode */
    }
  }, [
    theme,
    accent,
    background,
    glass,
    density,
    reduceMotion,
    reduceTransparency,
    modelId,
    modelManual,
    musicDir,
    booksDir,
    audiobooksDir,
    mirrorDelete,
    musicTarget,
  ]);

  // Run after appearance attributes are applied, including restored preferences.
  useEffect(() => watchSystemFavicon(), [theme, accent]);

  useEffect(() => {
    refresh();
    const t = setInterval(refresh, 5000);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function refresh() {
    if (refreshPending.current) return;
    refreshPending.current = true;
    setRefreshing(true);
    try {
      const [d, a] = await Promise.all([api.devices(), api.apps()]);
      setDevices(d);
      setApps(a);
      setBackendUp(true);
    } catch {
      setBackendUp(false);
    } finally {
      refreshPending.current = false;
      setRefreshing(false);
    }
  }

  // Match the device render to the real iPhone until the user picks manually.
  // Follows any detected iPhone (trusted or not) so an untrusted-but-plugged
  // iPhone 11 already shows its own art while it waits for Trust.
  useEffect(() => {
    if (modelManual) return;
    const known = devices.find((d) => d.model_id && DEVICE_MODELS.some((m) => m.id === d.model_id));
    if (known) setModelId(known.model_id);
  }, [devices, modelManual]);

  // Remember the last real iPhone seen over USB, so the Screen tab can
  // still draw the right contour when the cable drops but Wi-Fi mirroring
  // (AirPlay) keeps going.
  const liveModelId = devices[0]?.model_id || '';
  useEffect(() => {
    if (!liveModelId) return;
    try {
      localStorage.setItem('freetunes-model-id-live', liveModelId);
    } catch {
      /* private mode */
    }
  }, [liveModelId]);
  function storedLiveModel(): string {
    try {
      return localStorage.getItem('freetunes-model-id-live') || '';
    } catch {
      return '';
    }
  }

  const rows: SyncItem[] = useMemo(() => {
    if (!preview) return [];
    const all = [...preview.to_push, ...preview.to_delete, ...preview.to_skip];
    const q = query.trim().toLowerCase();
    if (!q) return all;
    return all.filter((r) => r.filename.toLowerCase().includes(q));
  }, [preview, query]);

  const jobRunning = job?.status === 'running' || job?.status === 'queued';

  // Sidebar badges remember each library's pending count, not just the tab
  // on screen — Preview updates its own library's badge.
  const counts = useMemo(() => ({ ...pushCounts }), [pushCounts]);

  const banner =
    backendUp === false
      ? { cls: 'off', text: 'Backend is not running — start it with: make dev-backend, then refresh.' }
      : devices.length === 0
        ? {
            cls: 'off',
            text: 'No iPhone detected — plug it in with a USB cable, unlock it, and tap Trust on the phone.',
          }
        : !devices[0].trusted
          ? {
              cls: 'warn',
              text: `Found ${devices[0].name || 'your iPhone'} but it is not trusted — tap Trust on the phone and unlock it.`,
            }
          : { cls: 'on', text: `Connected: ${devices[0].name} · iOS ${devices[0].ios_version}` };

  async function doPair() {
    const udid = devices[0]?.udid;
    if (!udid) return;
    setPairing(true);
    try {
      await api.pair(udid);
      await refresh();
    } finally {
      setPairing(false);
    }
  }

  // Each media view syncs its own folder; all default to the music folder.
  function dirFor(v: string): string {
    if (v === 'books') return booksDir;
    if (v === 'audiobooks') return audiobooksDir;
    return musicDir;
  }

  /** Restore every preference to its default (Settings → Reset calls this after clearing storage). */
  function resetPrefs() {
    setTheme('system');
    setAccent('blue');
    setBackground('aurora');
    setGlass('balanced');
    setDensity('comfortable');
    setReduceMotion(false);
    setReduceTransparency(false);
    setModelManual(false);
    setMusicDir('/home/aurelio/Music');
    setBooksDir('/home/aurelio/Music');
    setAudiobooksDir('/home/aurelio/Music');
    setMirrorDelete(false);
  }

  function changeMusicTarget(id: string) {
    setMusicTarget(id);
    setPreview(null);
    setExcluded(new Set());
    setJob(null);
  }

  async function installNative() {
    if (installingNative) return;
    const ok = window.confirm(
      "Install Gremlin on the iPhone?\n\nIt adds the Gremlin Framework and Plugin Pack (from the BigBoss Cydia repo, checksum-verified) to the phone. Songs are then imported through Apple's own code so they play in the Music app."
    );
    if (!ok) return;
    setInstallingNative(true);
    try {
      const st = await api.installNative();
      pushToast(
        st.gremlin_installed
          ? 'Gremlin installed — you can sync now'
          : 'Install finished, but Gremlin was not detected',
        st.gremlin_installed ? 'ok' : 'error'
      );
      await refresh();
    } catch (e) {
      pushToast(`Install failed: ${e instanceof Error ? e.message : e}`, 'error');
    } finally {
      setInstallingNative(false);
    }
  }

  async function doPreview() {
    if (!target) return;
    setBusy(true);
    try {
      const p = await api.preview(target, dirFor(view), mirrorDelete);
      setPreview(p);
      setExcluded(new Set());
      if (isSyncView) setPushCounts((c) => ({ ...c, [view]: p.to_push.length }));
    } catch (e) {
      pushToast(`Preview failed: ${e instanceof Error ? e.message : e}`, 'error');
    } finally {
      setBusy(false);
    }
  }

  async function pollJob(id: string) {
    try {
      const j = await api.syncJob(id);
      setJob(j);
      if (j.status === 'done' || j.status === 'error' || j.status === 'cancelled') {
        if (pollRef.current) {
          window.clearInterval(pollRef.current);
          pollRef.current = null;
        }
        setHistory((h) => [j, ...h].slice(0, 10));
        try {
          const all = await api.syncJobs();
          setHistory(all.slice(0, 10));
        } catch {
          /* keep local entry */
        }
        if (j.status === 'done') {
          pushToast(`Sync done: ${j.pushed.length} copied, ${j.deleted.length} removed.`, 'ok');
          await doPreview();
        } else if (j.status === 'cancelled') {
          pushToast('Sync cancelled — already-copied files stay on the iPhone.', 'warn');
        } else {
          pushToast(`Sync failed: ${j.error || 'unknown error'}`, 'error');
        }
      }
    } catch (e) {
      if (pollRef.current) {
        window.clearInterval(pollRef.current);
        pollRef.current = null;
      }
      pushToast(`Sync status lost: ${e instanceof Error ? e.message : e}`, 'error');
    }
  }

  async function doSync() {
    if (!target || job?.status === 'running' || job?.status === 'queued') return;
    try {
      const started = await api.startSyncJob(target, dirFor(view), mirrorDelete, [...excluded]);
      setJob(started);
      pushToast(`Sync started — ${started.total || '…'} files.`, 'info');
      if (pollRef.current) window.clearInterval(pollRef.current);
      pollRef.current = window.setInterval(() => pollJob(started.id), 500);
      void pollJob(started.id);
    } catch (e) {
      pushToast(`Sync failed to start: ${e instanceof Error ? e.message : e}`, 'error');
    }
  }

  async function doCancel() {
    if (!job) return;
    try {
      const j = await api.cancelSyncJob(job.id);
      setJob(j);
    } catch (e) {
      pushToast(`Cancel failed: ${e instanceof Error ? e.message : e}`, 'error');
    }
  }

  /** Drop files onto a sync view: stage into the library folder, re-Preview. */
  async function stageDropped(files: File[]) {
    if (!isSyncView || files.length === 0) return;
    const dir = dirFor(view);
    if (!dir) {
      pushToast('Set the library folder first, then drop files.', 'warn');
      return;
    }
    try {
      const res = await api.stageToLibrary(files, dir);
      pushToast(
        `Added ${res.staged.length} file${res.staged.length === 1 ? '' : 's'} to the library — previewing.`,
        'ok'
      );
      await doPreview();
    } catch (e) {
      pushToast(`Drop failed: ${e instanceof Error ? e.message : e}`, 'error');
    }
  }

  // Global shortcuts: Cmd/Ctrl+K palette, 1–9 views, / search, r refresh.
  useEffect(() => {
    const order = [
      'music',
      'books',
      'audiobooks',
      'photos',
      'screen',
      'files',
      'backup',
      'diagnostics',
      'toolbox',
    ];
    function onKey(e: KeyboardEvent) {
      const inField = /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName ?? '');
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPaletteOpen((o) => !o);
        return;
      }
      if (e.key === 'Escape') {
        if (paletteOpen) {
          setPaletteOpen(false);
          return;
        }
        if (showOnboard) return; // backdrop click dismisses instead
        if (window.innerWidth <= 900 && sidebarOpen) {
          setSidebarOpen(false);
          return;
        }
      }
      if (inField || paletteOpen) return;
      if (e.key === '/') {
        const el = document.getElementById('ft-sync-search');
        if (el) {
          e.preventDefault();
          el.focus();
        }
      } else if (e.key === 'r' && !e.metaKey && !e.ctrlKey) {
        void refresh();
      } else if (/^[1-9]$/.test(e.key)) {
        const v = order[Number(e.key) - 1];
        if (v) changeView(v);
      }
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [paletteOpen, showOnboard, sidebarOpen]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(
    () => () => {
      if (pollRef.current) window.clearInterval(pollRef.current);
    },
    []
  );

  useEffect(() => {
    api
      .syncJobs()
      .then((all) => setHistory(all.slice(0, 10)))
      .catch(() => {});
  }, []);

  // Defined per render (not memoized): actions must close over the current
  // view/preview/excluded or Preview/Sync would run against stale folders.
  const paletteActions = [
    { id: 'go-music', label: 'Go to Music', hint: '1', run: () => changeView('music') },
    { id: 'go-books', label: 'Go to Books', hint: '2', run: () => changeView('books') },
    { id: 'go-audiobooks', label: 'Go to Audiobooks', hint: '3', run: () => changeView('audiobooks') },
    { id: 'go-photos', label: 'Go to Photos', hint: '4', run: () => changeView('photos') },
    { id: 'go-screen', label: 'Go to Screen', hint: '5', run: () => changeView('screen') },
    { id: 'go-files', label: 'Go to Files', hint: '6', run: () => changeView('files') },
    { id: 'go-backup', label: 'Go to Backup', hint: '7', run: () => changeView('backup') },
    { id: 'go-diagnostics', label: 'Go to Diagnostics', hint: '8', run: () => changeView('diagnostics') },
    { id: 'go-toolbox', label: 'Go to Toolbox', hint: '9', run: () => changeView('toolbox') },
    { id: 'act-preview', label: 'Preview sync', hint: 'compare folders', run: () => void doPreview() },
    { id: 'act-sync', label: 'Sync selected', hint: 'background job', run: () => void doSync() },
    { id: 'act-refresh', label: 'Refresh device status', hint: 'R', run: () => void refresh() },
    { id: 'act-sidebar', label: 'Toggle sidebar', hint: '', run: () => setSidebarOpen((o) => !o) },
  ];

  return (
    <MotionConfig reducedMotion={reduceMotion ? 'always' : 'user'}>
      <div className={`ft-shell${sidebarOpen ? '' : ' sidebar-hidden'}`}>
        <div className="ft-bg" aria-hidden="true">
          <i className="ft-bg-a" />
          <i className="ft-bg-b" />
          <i className="ft-bg-c" />
          <i className="ft-bg-d" />
          <i className="ft-bg-e" />
          <i className="ft-bg-f" />
          {background === 'matrix' && !reduceMotion && <MatrixRain />}
          {background === 'rain' && !reduceMotion && <RainWindow />}
        </div>
        {sidebarOpen && (
          <Sidebar
            view={view}
            setView={changeView}
            counts={counts}
            apps={apps}
            connectedName={devices[0]?.name}
          />
        )}
        {sidebarOpen && (
          <button className="ft-backdrop" aria-label="Close sidebar" onClick={() => setSidebarOpen(false)} />
        )}
        <main
          className="ft-main"
          onDragEnter={(e) => {
            if (!isSyncView || !e.dataTransfer?.types.includes('Files')) return;
            e.preventDefault();
            dragDepth.current += 1;
            setDragOver(true);
          }}
          onDragOver={(e) => {
            if (isSyncView && dragOver) e.preventDefault();
          }}
          onDragLeave={() => {
            if (!isSyncView) return;
            dragDepth.current = Math.max(0, dragDepth.current - 1);
            if (dragDepth.current === 0) setDragOver(false);
          }}
          onDrop={(e) => {
            if (!isSyncView) return;
            e.preventDefault();
            dragDepth.current = 0;
            setDragOver(false);
            const files = [...(e.dataTransfer?.files ?? [])];
            if (files.length) void stageDropped(files);
          }}
        >
          {dragOver && isSyncView && (
            <div className="ft-drop-overlay" aria-hidden="true">
              <div>
                <strong>Drop to add to the {view} library</strong>
                <span>Files copy into {dirFor(view)}, then Preview runs.</span>
              </div>
            </div>
          )}
          <div className={`ft-devbanner ${banner.cls}`} role="status">
            <span>{banner.text}</span>
          </div>
          <DeviceHeader
            target={target}
            appName={appName}
            model={model}
            device={devices[0] ?? null}
            onSync={doSync}
            busy={busy || jobRunning}
            showTrust
            pairing={pairing}
            onPair={doPair}
            artPinned={modelManual}
          />
          <motion.div
            className={`ft-controls${isSyncView ? ' is-sync' : ''}`}
            role="toolbar"
            aria-label={
              isSyncView ? 'Sync options: library folder, search, and sync preview' : 'View options'
            }
            aria-orientation="horizontal"
            layout
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ type: 'spring', stiffness: 280, damping: 28, mass: 0.8 }}
          >
            <div className="ft-toolbar-context">
              <div className="ft-toolbar-copy" aria-live="polite" aria-atomic="true">
                <AnimatePresence mode="wait" initial={false}>
                  <motion.span
                    key={view}
                    className="ft-view-label"
                    initial={{ opacity: 0, y: 5 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -4 }}
                    transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
                  >
                    <span className="ft-view-label-title">{viewLabel}</span>
                    <span className="ft-view-label-separator" aria-hidden="true">
                      ·
                    </span>
                    <span className="ft-view-label-detail">{model.blurb}</span>
                  </motion.span>
                </AnimatePresence>
              </div>
            </div>
            <div className="ft-controls-icons">
              <motion.button
                type="button"
                className="ft-icon-btn ft-toolbar-btn"
                data-active={sidebarOpen || undefined}
                aria-expanded={sidebarOpen}
                aria-label="Toggle sidebar"
                onClick={() => setSidebarOpen((o) => !o)}
                whileTap={{ scale: 0.94 }}
                transition={{ type: 'spring', stiffness: 420, damping: 26 }}
              >
                <PanelLeft size={18} strokeWidth={1.9} aria-hidden="true" />
              </motion.button>
              <motion.button
                type="button"
                className={`ft-icon-btn ft-toolbar-btn${refreshing ? ' is-refreshing' : ''}`}
                aria-label="Refresh device status"
                aria-busy={refreshing}
                onClick={() => void refresh()}
                title={refreshing ? 'Checking your iPhone' : 'Check again for your iPhone'}
                whileTap={{ scale: 0.94 }}
                transition={{ type: 'spring', stiffness: 420, damping: 26 }}
              >
                <RefreshCw className="ft-refresh-icon" size={18} strokeWidth={1.9} aria-hidden="true" />
              </motion.button>
              <span className="ft-toolbar-separator" aria-hidden="true" />
              <CommandBar onOpen={() => setPaletteOpen(true)} />
            </div>
            {isSyncView ? (
              <div className="ft-sync-controls">
                <div className="ft-field">
                  <label htmlFor="ft-library">Library on this computer</label>
                  <input
                    id="ft-library"
                    value={dirFor(view)}
                    onChange={(e) => {
                      const v = e.target.value;
                      if (view === 'books') setBooksDir(v);
                      else if (view === 'audiobooks') setAudiobooksDir(v);
                      else setMusicDir(v);
                    }}
                    placeholder="/path/to/library"
                  />
                </div>
                {view === 'music' && nativeApp ? (
                  <div className="ft-field narrow">
                    <label htmlFor="ft-music-target">Send to</label>
                    <GlassSelect
                      id="ft-music-target"
                      label="Music destination"
                      value={useNative ? NATIVE_MUSIC_ID : 'org.videolan.vlc-ios'}
                      onChange={changeMusicTarget}
                      options={[
                        { value: 'org.videolan.vlc-ios', label: 'VLC', hint: 'File Sharing' },
                        { value: NATIVE_MUSIC_ID, label: nativeApp.name, hint: 'Apple Music app' },
                      ]}
                    />
                  </div>
                ) : null}
                {nativeNeedsGremlin ? (
                  <div className="ft-field narrow">
                    <label htmlFor="ft-install-gremlin">Setup needed</label>
                    <button
                      id="ft-install-gremlin"
                      className="ft-sync-btn"
                      disabled={installingNative}
                      onClick={() => void installNative()}
                      title="Install Gremlin on the jailbroken iPhone so songs can be imported into the Music app"
                    >
                      {installingNative ? 'Installing…' : 'Install Gremlin'}
                    </button>
                  </div>
                ) : null}
                <div className="ft-field narrow">
                  <label htmlFor="ft-sync-search">Search sync list</label>
                  <input
                    id="ft-sync-search"
                    type="search"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder="Search files"
                  />
                </div>
                <button
                  className="ft-sync-btn"
                  disabled={busy || !target}
                  onClick={doPreview}
                  title={`Compare ${dirFor(view) || 'your library folder'} with ${appName || 'the app'} and list what would be copied`}
                >
                  Preview sync
                </button>
                <button
                  className="ft-sync-btn primary"
                  disabled={!preview || jobRunning || !target}
                  onClick={doSync}
                  title="Copy the selected files to the iPhone as a background job"
                >
                  {jobRunning ? 'Syncing…' : 'Sync selected'}
                </button>
              </div>
            ) : null}
          </motion.div>
          {isSyncView && job && (
            <div className="ft-jobbar" role="status" aria-label="Sync progress">
              <ProgressTicks
                value={job.done}
                max={job.total}
                status={
                  job.status === 'done'
                    ? 'done'
                    : job.status === 'error'
                      ? 'error'
                      : job.status === 'cancelled'
                        ? 'cancelled'
                        : 'running'
                }
                label={
                  job.status === 'done'
                    ? `Done — ${job.pushed.length} copied, ${job.deleted.length} removed`
                    : job.status === 'cancelled'
                      ? `Cancelled at ${job.done}/${job.total}`
                      : job.status === 'error'
                        ? `Failed: ${job.error || 'unknown error'}`
                        : `${job.done}/${job.total || '…'} files`
                }
                detail={job.current || undefined}
              />
              {jobRunning && (
                <button className="ft-link-btn" onClick={doCancel}>
                  Cancel
                </button>
              )}
            </div>
          )}
          {view === 'device' ? (
            <DevicePanel device={devices[0] ?? null} />
          ) : view === 'backup' ? (
            <BackupView udid={devices[0]?.udid ?? ''} />
          ) : view === 'photos' ? (
            <PhotosView udid={devices[0]?.udid ?? ''} />
          ) : view === 'screen' ? (
            <ScreenView
              udid={devices[0]?.udid ?? ''}
              modelId={devices[0]?.model_id || storedLiveModel() || modelId}
              deviceName={devices[0]?.name}
            />
          ) : view === 'files' ? (
            <FilesView udid={devices[0]?.udid ?? ''} />
          ) : view === 'diagnostics' ? (
            <DiagnosticsView udid={devices[0]?.udid ?? ''} />
          ) : view === 'toolbox' ? (
            <ToolboxView musicDir={musicDir} udid={devices[0]?.udid ?? ''} />
          ) : view === 'firmware' ? (
            <FirmwareView udid={devices[0]?.udid ?? ''} productType={devices[0]?.product_type ?? ''} />
          ) : view === 'docs' ? (
            <DocsView />
          ) : view === 'settings' ? (
            <SettingsView
              theme={theme}
              setTheme={setTheme}
              accent={accent}
              setAccent={setAccent}
              background={background}
              setBackground={setBackground}
              glass={glass}
              setGlass={setGlass}
              density={density}
              setDensity={setDensity}
              reduceMotion={reduceMotion}
              setReduceMotion={setReduceMotion}
              reduceTransparency={reduceTransparency}
              setReduceTransparency={setReduceTransparency}
              modelId={modelId}
              modelAuto={!modelManual}
              onPickModel={(id) => {
                if (id === 'auto') setModelManual(false);
                else {
                  setModelManual(true);
                  setModelId(id);
                }
              }}
              detectedModelName={
                devices[0]?.model_id
                  ? (DEVICE_MODELS.find((m) => m.id === devices[0].model_id)?.name ?? devices[0].model_id)
                  : ''
              }
              musicDir={musicDir}
              setMusicDir={setMusicDir}
              booksDir={booksDir}
              setBooksDir={setBooksDir}
              audiobooksDir={audiobooksDir}
              setAudiobooksDir={setAudiobooksDir}
              mirrorDelete={mirrorDelete}
              setMirrorDelete={setMirrorDelete}
              backendUp={backendUp}
              backendUrl={__BACKEND_ORIGIN__}
              onReset={resetPrefs}
            />
          ) : (
            <>
              {view === 'books' && <OpdsPanel booksDir={booksDir} />}
              {view === 'audiobooks' && <AudiobookPanel dir={audiobooksDir} />}
              <SyncTable
                rows={rows}
                excluded={excluded}
                onToggleExclude={toggleExclude}
                onToggleAll={toggleAllExclude}
                disabled={jobRunning}
              />
              {history.length > 0 && (
                <details className="ft-tech">
                  <summary>Sync history (last {history.length})</summary>
                  <ul className="ft-history">
                    {history.map((h) => (
                      <li key={h.id}>
                        <span
                          className={`pill ${h.status === 'done' ? 'push' : h.status === 'cancelled' ? 'skip' : 'delete'}`}
                        >
                          {h.status}
                        </span>{' '}
                        {h.pushed.length} copied, {h.deleted.length} removed · {h.done}/{h.total} ·{' '}
                        {h.finished_at || h.created_at}
                      </li>
                    ))}
                  </ul>
                </details>
              )}
            </>
          )}
          <NotificationStack items={toasts} onDismiss={dismissToast} />
          <CommandPalette open={paletteOpen} onClose={() => setPaletteOpen(false)} actions={paletteActions} />
          {showOnboard && (
            <OnboardingWizard
              onDone={() => {
                dismissOnboarding();
                setShowOnboard(false);
              }}
              onGo={(v) => {
                dismissOnboarding();
                setShowOnboard(false);
                changeView(v);
              }}
            />
          )}
        </main>
      </div>
    </MotionConfig>
  );
}
