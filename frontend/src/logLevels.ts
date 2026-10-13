/**
 * Device-log taxonomy: filter levels + classification keywords.
 *
 * Mirrors `backend/app/services/diagnostics.py` (`LEVEL_INFO`,
 * `ERROR_HINT_INFO`, `WARN_HINT_INFO`). Keep both sides in sync: the backend
 * decides the level, the viewer only explains it.
 *
 * Correct names — "tipo/subtipo" was wrong, don't use it:
 * - **Filter level** = the `level=` filter: all | warn | error | info.
 *   This is freetunes' own filter, NOT Apple's log level.
 * - **Classification keyword** = the word that pushed one line into
 *   error/warn (`match` on each `SyslogEntry`). Info lines have none.
 * - **iOS level tag** = Apple's own `<Debug> <Info> <Notice> <Error> …`
 *   tag from the unified logging system (`os_log`). freetunes only sees it
 *   as text: `<Error>` contains "error", `<Notice>` contains "notice".
 * - **Process** = who wrote the line (`proc` on each entry).
 */

export type LogLevelId = 'all' | 'warn' | 'error' | 'info';
export type LogRowLevel = 'error' | 'warn' | 'info';

export interface LogLevelMeta {
  id: LogLevelId;
  /** Segment button label. */
  label: string;
  /** One-line explanation — also the button `title` tooltip. */
  tooltip: string;
  /** Longer card text for the “How is each line classified?” help. */
  long: string;
  /** What the filter keeps, in plain words. */
  includes: string;
  /** When to reach for this filter. */
  whenToUse: string;
}

export const LOG_LEVEL_ORDER: LogLevelId[] = ['all', 'warn', 'error', 'info'];

export const LOG_LEVELS: Record<LogLevelId, LogLevelMeta> = {
  all: {
    id: 'all',
    label: 'All',
    tooltip: 'All lines, unfiltered — the raw tail as iOS wrote it.',
    long: 'No freetunes filtering. iOS writes Debug through Fault into one stream; you see it all, newest last.',
    includes: 'Keeps every line.',
    whenToUse: 'Start here to see the raw tail, then narrow down.',
  },
  warn: {
    id: 'warn',
    label: 'Warnings+',
    tooltip: 'Warnings AND errors — start here when asking “is something wrong?”.',
    long: 'Every warning plus every error. Info chatter is hidden, so a repeated red/amber process stands out.',
    includes: 'Keeps warn + error lines.',
    whenToUse: 'The best default when hunting problems.',
  },
  error: {
    id: 'error',
    label: 'Errors',
    tooltip: 'Only errors — failures, the smallest and most serious slice.',
    long: 'Only lines with a failure keyword. When this is empty, there is no smoking gun in the current window — widen to Warnings+.',
    includes: 'Keeps error lines only.',
    whenToUse: 'Find the one failure behind a symptom.',
  },
  info: {
    id: 'info',
    label: 'Info',
    tooltip: 'Routine chatter with no error/warn keyword — the largest, noisiest slice.',
    long: 'Everything left over: normal heartbeats from configd, wifid, SpringBoard and friends. Noisy by design — a quiet phone still streams little, a busy one streams a lot. By itself it never means “healthy” or “sick”.',
    includes: 'Keeps info lines only.',
    whenToUse: 'Check what the phone was doing around a timestamp, or confirm a process is alive at all.',
  },
};

/**
 * Keyword verdict — do I care when this word shows up?
 * - noise: almost always routine; the word is usually a tag or a field name.
 * - watch: one line is normal; the same process repeating it is a lead.
 * - open:  rare and serious — read the lines around it.
 */
export type LineVerdict = 'noise' | 'watch' | 'open';

export const LINE_VERDICTS: Record<LineVerdict, { label: string; tooltip: string; tone: string }> = {
  noise: {
    label: 'Usually noise',
    tooltip: 'Routine — the word is usually Apple’s tag or a field name, not a problem.',
    tone: 'is-ok',
  },
  watch: {
    label: 'Watch for repeats',
    tooltip: 'One line is normal. The same process repeating it, or lines next to a symptom, is a lead.',
    tone: 'is-warn',
  },
  open: {
    label: 'Worth a look',
    tooltip: 'Rare and serious — read the lines around it and check Crash reports for the same minute.',
    tone: 'is-error',
  },
};

/** A word that pushes a line into red/amber. `tooltip` stays the one-liner
 *  (backend `*_HINT_INFO` mirrors it); `what` + `action` power the legend. */
export interface LogSubtype {
  keyword: string;
  level: LogRowLevel;
  /** One-liner — tooltip + legend title (mirrored in the backend). */
  tooltip: string;
  /** What this word usually means on iOS (2–3 sentences). */
  what: string;
  /** What to do when you keep seeing it. */
  action: string;
  /** Short realistic fragment, shown in the legend. */
  example: string;
  /** Do I care? See LINE_VERDICTS. */
  verdict: LineVerdict;
  /** Harmless words/fields that contain the keyword by accident. */
  lookalikes: string;
}

/** Error keywords — any of these words makes a line red. Checked first,
 *  so they win over warning words. */
export const ERROR_SUBTYPES: LogSubtype[] = [
  {
    keyword: 'error',
    level: 'error',
    verdict: 'watch',
    lookalikes: 'NSError dumps, “errors: 0”, “no error” — and Apple’s own <Error> tag, which is real.',
    tooltip: 'Generic failure word; also matches Apple’s own <Error> tag (os_log_error, always persisted).',
    what: 'The catch-all: either a component writing the word “error”, or Apple’s <Error> level tag from the unified logging system (os_log_error), which the system always persists to disk.',
    action:
      'Group by process: one process repeating “error” is a lead; scattered single errors are usually noise.',
    example: 'backupd error: snapshot failed',
  },
  {
    keyword: 'fault',
    level: 'error',
    verdict: 'watch',
    lookalikes: '“default” contains “fault” — DefaultRoute, Defaults, <Default> all turn a line red.',
    tooltip:
      'Apple’s most serious level (os_log_fault): a component reporting itself as broken, with extra diagnostics captured.',
    what: 'Fault is the top of Apple’s scale — above error. Code logs a fault when an invariant breaks (a state that should be impossible). The system captures richer diagnostics for faults than for plain errors.',
    action: 'Treat like an error but heavier: note the process and look for a matching crash report.',
    example: 'os_fault in mediaserverd',
  },
  {
    keyword: 'failed',
    level: 'error',
    verdict: 'watch',
    lookalikes: 'Lookup/probe results like “steps lookup failed” in <Debug> lines are routine.',
    tooltip: 'An operation ran and finished as a failure — often retryable.',
    what: 'Something was attempted and did not succeed: a snapshot, a sync, a network request, a write. Often followed by a retry or a fallback, which is why “failed” alone is not proof anything is broken.',
    action:
      'Read the next lines: “failed … retrying … ok” is transient; “failed” looping every few seconds is the real problem.',
    example: 'snapshot failed, retrying',
  },
  {
    keyword: 'crash',
    level: 'error',
    verdict: 'open',
    lookalikes: '“crashpad”, “crashCount=0”, “CrashReporter” in config dumps.',
    tooltip: 'A process died abnormally — iOS’s ReportCrash writes a .ips file for it.',
    what: 'The process terminated unexpectedly (exception, bad memory access, watchdog kill). Apple documents crash reports as the record of how the app terminated, including the code on each thread.',
    action:
      'Open the Crash reports card and match app + date — the .ips file is the primary evidence, the log line is just the pointer.',
    example: 'SpringBoard crash detected',
  },
  {
    keyword: 'panic',
    level: 'error',
    verdict: 'open',
    lookalikes: 'Rare — “panicked” in a message about a past panic still counts.',
    tooltip: 'Kernel panic — the whole device went down or nearly did; always worth opening.',
    what: 'A panic means the kernel itself hit an unrecoverable state and the device rebooted (or froze on the way). Unlike an app crash, a panic implicates hardware, drivers or the kernel — never just one app.',
    action:
      'Always open it: check the timestamp against unexpected reboots, then look for a panic log (panic-*.ips) alongside normal crash reports.',
    example: 'panic: kernel trap',
  },
  {
    keyword: 'exception',
    level: 'error',
    verdict: 'watch',
    lookalikes: 'State dumps like “CameraException(None)” and “exceptionCount=0”.',
    tooltip: 'Unhandled exception thrown by app or system code (e.g. NSException).',
    what: 'An Objective-C/Swift exception propagated without a handler — bad argument, out-of-bounds access, violated assertion. It usually ends the process, so it pairs with a crash report.',
    action:
      'Note the exception name if shown, match it to the .ips file, and reproduce the triggering action.',
    example: 'uncaught exception NSRange',
  },
  {
    keyword: 'denied',
    level: 'error',
    verdict: 'watch',
    lookalikes: 'Status fields like “denied=0” or “not denied”.',
    tooltip:
      'Sandbox/permission refusal — iOS blocked something an app tried (Apple documents these as sandbox violations).',
    what: 'Apple’s sandbox stops processes from exceeding their privileges (file writes, network, device access) and the denial is logged, e.g. “Sandbox: App deny(1) file-write /path”. Denials are enforcement working as designed, not a bug in iOS.',
    action:
      'Check what was blocked and which app: a blocked path your workflow needs is a lead; background denials from system daemons are usually harmless.',
    example: 'sandbox denied file-write',
  },
  {
    keyword: 'timeout',
    level: 'error',
    verdict: 'watch',
    lookalikes: 'Settings such as “timeout=30” or “timeout, <private>” in <Debug> lines.',
    tooltip: 'Timed out waiting — network, lock or IPC reply that never came.',
    what: 'An operation waited longer than its deadline: sync, backup, network request, inter-process reply. Timeouts are the classic transient failure — they happen on bad networks and busy systems.',
    action:
      'Transient once; a pattern if it repeats at fixed intervals or for one host — then check connectivity and the other endpoint.',
    example: 'sync timeout after 30s',
  },
  {
    keyword: 'corrupt',
    level: 'error',
    verdict: 'open',
    lookalikes: 'Rare — “isCorrupt: NO” style status fields.',
    tooltip: 'Corrupt data detected — file, database or cache header that does not parse.',
    what: 'A component read data that fails validation: truncated file, bad database page, damaged cache. Unlike timeouts, corruption does not heal by retrying — the bytes themselves are suspect.',
    action:
      'Back up first, then re-sync or restore that data; if several processes report corruption, suspect storage rather than one app.',
    example: 'corrupt database header',
  },
];

/** Warning keywords — any of these words makes a line amber, unless an
 *  error word in the same line already made it red. First hit wins, so
 *  "slow" sits before "low" (it contains it) — same order as the backend. */
export const WARN_SUBTYPES: LogSubtype[] = [
  {
    keyword: 'warn',
    level: 'warn',
    verdict: 'watch',
    lookalikes: '“warning=0”, “noWarn” flags in state dumps.',
    tooltip: 'Generic caution word — including iOS low-memory (Jetsam) warnings.',
    what: 'The catch-all for caution: memory warnings, resource warnings, API warnings. Apple’s Jetsam memory system also surfaces through “memory warn” style lines before the system starts killing processes.',
    action:
      'Read the noun after “warn”: memory/disk/battery warnings deserve attention, vague ones usually do not.',
    example: 'memory warn: Jetsam',
  },
  {
    keyword: 'notice',
    level: 'warn',
    verdict: 'noise',
    lookalikes: 'Every <Notice> tag — this keyword is almost always the tag itself.',
    tooltip: 'Matches Apple’s <Notice> tag — the default os_log level: routine, persisted chatter.',
    what: 'In Apple’s unified logging, the default level shows as <Notice>. It is persisted to disk and carries no severity by itself — most wifid/configd routine lines wear this tag. freetunes flags it as a warning only so Warnings+ stays a useful “not-info” bucket.',
    action: 'Ignore single notices; only clusters from one process around a symptom matter.',
    example: 'wifid(WiFiPolicy)[54] <Notice>',
  },
  {
    keyword: 'throttle',
    level: 'warn',
    verdict: 'watch',
    lookalikes: '“throttleLevel 0” / “unthrottled” status lines.',
    tooltip: 'The device is deliberately slowing something down — power, thermal or policy.',
    what: 'Throttling is iOS protecting itself: reducing CPU, radio, background work or charging rate to stay within power/thermal/policy budgets. The throttled work is delayed, not failed.',
    action:
      'Check for sibling thermal/low-power lines; if the phone is hot or in Low Power Mode, throttling is expected.',
    example: 'throttled for 2s',
  },

  {
    keyword: 'slow',
    level: 'warn',
    verdict: 'watch',
    lookalikes: '“slowPath”, “slowdown=0” style fields.',
    tooltip: 'Slow operation — a performance hint, not a failure.',
    what: 'Something took longer than its budget: frame commit, launch, IPC reply. Slow lines mark where time went, which is why they cluster around hangs and stutters rather than crashes.',
    action: 'Note the process and duration; pair with timeouts or watchdog lines if the UI actually hung.',
    example: 'slow frame commit',
  },
  {
    keyword: 'low',
    level: 'warn',
    verdict: 'watch',
    lookalikes: '“allow”, “below”, “follow”, “flow”, “lowPower=0” — very common look-alikes.',
    tooltip: 'Low resource — memory, disk, battery or signal. Memory pressure can end in Jetsam kills.',
    what: '“Low” always quantifies a resource running out. Low memory is the sharpest: Apple’s Jetsam mechanism kills processes (largest first) when pages run out, which then looks like a crash. Low disk/battery/signal degrade features instead of killing.',
    action:
      'Check storage and battery; if apps “crash” under load with low-memory lines nearby, read the Jetsam event report, not just the log tail.',
    example: 'low memory warning',
  },
  {
    keyword: 'deprecat',
    level: 'warn',
    verdict: 'noise',
    lookalikes: 'None — only ever means deprecation.',
    tooltip: 'Deprecated API in use — developer noise, harmless unless it is your app.',
    what: 'A process called an API Apple marked deprecated. The call still works; the warning exists for developers to migrate before a future iOS removes it.',
    action: 'Ignore unless you develop the app named in the line.',
    example: 'deprecated API usage',
  },
  {
    keyword: 'retry',
    level: 'warn',
    verdict: 'watch',
    lookalikes: '“retryCount=0”, “maxRetry” settings.',
    tooltip: 'The operation will be retried — transient by definition; loops are the problem.',
    what: 'A failure with a plan: the component schedules another attempt. One retry that succeeds is the system working; retries that never succeed are a failure wearing a warning word.',
    action:
      'Watch the outcome: “retry … ok” is fine, “retry” every N seconds forever is the symptom to chase.',
    example: 'will retry in 5s',
  },

  {
    keyword: 'thermal',
    level: 'warn',
    verdict: 'watch',
    lookalikes: 'The process name thermalmonitord, and “ThermalBudget”/“thermalState 0” polls.',
    tooltip: 'Thermal pressure — the device is warm and may throttle CPU, radio or charging.',
    what: 'iOS monitors temperature and sheds load before damage: throttling performance, dimming, pausing charging. Thermal lines explain a whole class of “slow while hot” behavior.',
    action: 'Cool down, remove the case, unplug if charging; re-test cold before blaming an app.',
    example: 'thermal warn: throttled',
  },
];

export const SUBTYPE_BY_KEYWORD: Record<string, LogSubtype> = Object.fromEntries(
  [...ERROR_SUBTYPES, ...WARN_SUBTYPES].map((s) => [s.keyword, s])
);

/** What the Info filter is and is not. Info has no keywords by definition. */
export const INFO_GUIDE = {
  title: 'Info — routine iOS chatter',
  what: 'Info is the remainder: every line with none of the 17 keywords above. It is mostly Apple’s Debug/Info/Default levels doing their job — heartbeats, state changes, successful operations.',
  noisy:
    'It is the largest slice by far, and its volume says nothing about health: a locked phone streams almost nothing, an unlocking phone bursts. Never read “many info lines” as a problem.',
  tip: 'Use Info to answer “was the process alive?” and “what happened right before timestamp T?” — then switch back to Warnings+ for verdicts.',
};

/** Processes you will meet constantly, so info lines read less cryptic.
 *  The first ten are the classics (also listed in the Docs view); the rest
 *  are daemons that dominate a modern iOS tail. */
export const COMMON_PROCS: { name: string; blurb: string }[] = [
  { name: 'kernel', blurb: 'The core itself — memory (Jetsam), panics, IOSurface spam.' },
  { name: 'SpringBoard', blurb: 'Home screen + app launching; crashes here kill the UI.' },
  { name: 'backboardd', blurb: 'Touch/display pipeline; hangs show up here first.' },
  { name: 'configd', blurb: 'System configuration daemon — constant, mostly harmless.' },
  { name: 'wifid', blurb: 'Wi-Fi policy and scans; the classic <Notice> chatterbox.' },
  { name: 'backupd', blurb: 'Backup engine — “error/failed” here threatens backups.' },
  { name: 'CommCenter', blurb: 'Cellular radio; signal/timeout lines belong here.' },
  { name: 'mDNSResponder', blurb: 'Local networking (Bonjour/AirPlay discovery).' },
  { name: 'identityservicesd', blurb: 'Apple ID / iMessage / FaceTime identity traffic.' },
  { name: 'mediaserverd', blurb: 'Audio/video pipeline; faults here break playback.' },
  {
    name: 'locationd',
    blurb:
      'Location, motion and step counting — often the loudest process; its <Debug> “failed”/“timeout” lines are routine.',
  },
  {
    name: 'audiomxd',
    blurb: 'Audio routing and sessions (newer iOS); MediaSafetyNet state dumps are not errors.',
  },
  { name: 'cameracaptured', blurb: 'Camera capture pipeline; logs state even while the camera is off.' },
  { name: 'thermalmonitord', blurb: 'Temperature polling — its name alone matches “thermal”.' },
  {
    name: 'runningboardd',
    blurb: 'Decides which apps run, suspend or get killed; explains many “terminated” lines.',
  },
  { name: 'dasd', blurb: 'Background task scheduler (Duet); decides when deferred work may run.' },
  { name: 'powerd', blurb: 'Power management — sleep, wake, charging and battery assertions.' },
  { name: 'bluetoothd', blurb: 'Bluetooth stack — AirPods, Watch, car; connection drops show here.' },
  { name: 'nfcd', blurb: 'NFC for Apple Pay and tags.' },
  { name: 'nearbyd', blurb: 'Ultra Wideband / Nearby Interaction (AirTag, precise finding).' },
  { name: 'biometrickitd', blurb: 'Face ID / Touch ID sensor.' },
  { name: 'routined', blurb: 'Significant Locations and routine prediction.' },
  {
    name: 'WirelessRadioManagerd',
    blurb:
      'Coordinates Wi-Fi, cellular and Bluetooth radios so they do not interfere — very chatty, routine.',
  },
  { name: 'symptomsd', blurb: 'Network quality monitor — flags bad Wi-Fi/cellular paths.' },
  { name: 'apsd', blurb: 'Apple Push Notification service connection.' },
  { name: 'nsurlsessiond', blurb: 'Background downloads and uploads for apps.' },
  { name: 'cloudd', blurb: 'iCloud (CloudKit) sync; “retry”/“failed” here is often a slow network.' },
  {
    name: 'softwareupdated',
    blurb: 'iOS update checks and downloads — pairs with OTAUpdate crash-store files.',
  },
  {
    name: 'ptpd',
    blurb: 'Photo transfer to a computer (PTP) — active while freetunes or Photos reads the camera roll.',
  },
  {
    name: 'appstored',
    blurb: 'App Store installs, updates and purchases — busy after an update or restore.',
  },
  { name: 'itunescloudd', blurb: 'Apple Music / iTunes library cloud sync.' },
  { name: 'amsaccountsd', blurb: 'Apple Media Services account (App Store, Music, TV sign-in).' },
  { name: 'mediaplaybackd', blurb: 'Media playback sessions (newer iOS) — pairs with audiomxd.' },
  { name: 'mapspushd', blurb: 'Maps background updates (traffic, saved places).' },
  {
    name: 'powerexperienced',
    blurb: 'Battery-experience features such as optimized charging and Low Power Mode decisions.',
  },
  { name: 'CategoriesService', blurb: 'App categories used by Screen Time.' },
  { name: 'trustd', blurb: 'Certificate checks for TLS connections.' },
  { name: 'searchd', blurb: 'Spotlight search indexing.' },
];

/** Apple’s own level tags (unified logging), as they appear inside
 *  relayed lines — e.g. `wifid(WiFiPolicy)[54] <Notice>:`. freetunes does
 *  not decide colour from them, but they tell you how serious the writer
 *  thought the line was. */
export const IOS_TAGS: { tag: string; weight: number; what: string }[] = [
  {
    tag: 'Debug',
    weight: 0,
    what: 'Developer detail, normally never stored. Red/amber words here are almost always noise.',
  },
  { tag: 'Info', weight: 1, what: 'Helpful context kept in memory. Routine.' },
  {
    tag: 'Notice',
    weight: 2,
    what: 'The default level (“Default”), persisted. Routine — freetunes shows it amber via “notice”.',
  },
  {
    tag: 'Error',
    weight: 3,
    what: 'The writer says something failed. Always persisted — worth a look when one process repeats it.',
  },
  {
    tag: 'Fault',
    weight: 4,
    what: 'The top of the scale: a bug or broken invariant, with extra diagnostics captured.',
  },
];

/** Apple’s tag on one line (`<Debug>` … `<Fault>`; `<Default>` → Notice). */
export function lineTag(text: string): string {
  const m = /<(Debug|Info|Notice|Default|Error|Fault)>/.exec(text || '');
  if (!m) return '';
  return m[1] === 'Default' ? 'Notice' : m[1];
}

/**
 * Is this keyword hit a probable false alarm? freetunes matches substrings,
 * so `default` hits “fault” and `thermalmonitord` hits “thermal”. A hit is
 * *embedded* when every occurrence sits inside a longer word (letter
 * before it, or a capital right after — camelCase like `ThermalBudget`)
 * or inside the process name. Explanatory only: the level stays as is.
 */
export function keywordIsEmbedded(text: string, keyword: string, proc = ''): boolean {
  if (!keyword) return false;
  const src = text || '';
  const low = src.toLowerCase();
  const p = proc.toLowerCase();
  let i = low.indexOf(keyword);
  if (i < 0) return false;
  while (i >= 0) {
    const before = src[i - 1] ?? '';
    const after = src[i + keyword.length] ?? '';
    const word = wordAt(src, i);
    const inProc = !!p && word.toLowerCase() === p;
    const inWord = /[A-Za-z]/.test(before) || /[A-Z]/.test(after);
    if (!inProc && !inWord) return false;
    i = low.indexOf(keyword, i + 1);
  }
  return true;
}

/** The whole token around index `i` (letters, digits, `_ . -`). */
function wordAt(src: string, i: number): string {
  const left = /[A-Za-z0-9_.-]*$/.exec(src.slice(0, i))?.[0] ?? '';
  const right = /^[A-Za-z0-9_.-]*/.exec(src.slice(i))?.[0] ?? '';
  return left + right;
}

/** The token containing the first hit of `keyword` — e.g. `CameraException`. */
export function wordAround(text: string, keyword: string): string {
  const i = (text || '').toLowerCase().indexOf(keyword);
  return i < 0 ? '' : wordAt(text, i).slice(0, 40);
}

/** Apple’s own level tags, as they appear inside relayed lines. */
export const IOS_TAGS_GUIDE =
  'Apple’s unified logging (os_log) grades severity as Debug < Info < Default (<Notice>) < Error < Fault. ' +
  'Debug lives in memory only; Info/Default/Notice are routine and persisted; Error/Fault are always persisted. ' +
  'freetunes does not read the tag — it matches words, so <Error> lands in Errors via “error” and <Notice> lands in Warnings via “notice”.';

/** Client-side fallback when an entry predates the backend `match` field. */
export function matchHint(line: string): { level: LogRowLevel; keyword: string } {
  const low = (line || '').toLowerCase();
  for (const s of ERROR_SUBTYPES) {
    if (s.keyword && low.includes(s.keyword)) return { level: 'error', keyword: s.keyword };
  }
  for (const s of WARN_SUBTYPES) {
    if (s.keyword && low.includes(s.keyword)) return { level: 'warn', keyword: s.keyword };
  }
  return { level: 'info', keyword: '' };
}

/** Tooltip for a log row badge: why this color. */
export function rowLevelTooltip(level: LogRowLevel, keyword: string): string {
  if (level === 'error') {
    const sub = SUBTYPE_BY_KEYWORD[keyword];
    return sub
      ? `Error — matched “${keyword}”: ${sub.tooltip}`
      : 'Error — contains a failure keyword (error, crash, denied, …).';
  }
  if (level === 'warn') {
    const sub = SUBTYPE_BY_KEYWORD[keyword];
    return sub
      ? `Warning — matched “${keyword}”: ${sub.tooltip}`
      : 'Warning — contains a caution keyword (warn, retry, thermal, …).';
  }
  return 'Info — routine iOS chatter, no error/warn keyword matched.';
}

export const PROC_TOOLTIP =
  'Process that wrote this line — parsed from “proc[pid]:” or “proc(subsystem)[pid] <Level>:”. Try it in the search box to isolate one app.';
