/**
 * Crash-report taxonomy: kinds + exception / termination hints.
 *
 * Mirrors `backend/app/services/diagnostics.py` (`CRASH_KIND_INFO`).
 * Keep both sides in sync: the backend classifies from the filename,
 * the viewer only explains it.
 *
 * Sources (Apple Developer Documentation, 2026):
 * - Interpreting the JSON format of a crash report
 *   https://developer.apple.com/documentation/xcode/interpreting-the-json-format-of-a-crash-report
 * - Examining the fields in a crash report
 *   https://developer.apple.com/documentation/xcode/examining-the-fields-in-a-crash-report
 * - Understanding the exception types in a crash report
 *   https://developer.apple.com/documentation/xcode/understanding-the-exception-types-in-a-crash-report
 * - Identifying high-memory use with Jetsam event reports
 *   https://developer.apple.com/documentation/xcode/identifying-high-memory-use-with-jetsam-event-reports
 *
 * Correct names — mirrors the device-log viewer wording:
 * - **Kind** = panic | jetsam | crash | unknown: freetunes' own filter,
 *   decided from the real `bug_type` first (309 crash, 298 jetsam,
 *   210/115 panic) with the filename as fallback
 *   (backend `classify_crash_kind` + `BUG_TYPE_KIND`). Not Apple's level.
 * - **Exception** = the Mach exception + BSD signal from the `.ips`
 *   JSON header (`exception.type` + `exception.signal`), e.g.
 *   `EXC_CRASH (SIGABRT)`. Parsed locally from the first 64KB.
 * - **Reason** = termination info (`termination.namespace/code/indicator`
 *   or legacy `Termination Reason`), e.g. `Namespace SPRINGBOARD,
 *   Code 0x8badf00d` (watchdog kill).
 * - **.ips file** = JSON since iOS 15: one metadata object + one
 *   report object (exception, termination, threads, binary images).
 */

export type CrashKindId = 'crash' | 'jetsam' | 'panic' | 'unknown';

export interface CrashKindMeta {
  id: CrashKindId;
  /** Pill label. */
  label: string;
  /** One-line explanation — also the pill `title` tooltip. */
  tooltip: string;
  /** Longer card text for the "How is each crash classified?" help. */
  long: string;
  /** What the filter keeps, in plain words. */
  includes: string;
  /** When to reach for this filter. */
  whenToUse: string;
}

export const CRASH_KIND_ORDER: CrashKindId[] = ['crash', 'jetsam', 'panic'];

export const CRASH_KINDS: Record<CrashKindId, CrashKindMeta> = {
  crash: {
    id: 'crash',
    label: 'crash',
    tooltip: 'App or system process crash (.ips) — ReportCrash wrote a file for a dead process.',
    long: 'A process died abnormally: unhandled exception, bad memory access, abort(), or killed by another component. The .ips file holds the exception type, termination reason and thread backtraces — that file is the evidence.',
    includes: 'Keeps app / daemon crashes, plus resource samples and system logs.',
    whenToUse:
      'Most files here are samples or housekeeping, not deaths — the report list below says which. One app really crashing on repeat is the lead.',
  },
  jetsam: {
    id: 'jetsam',
    label: 'jetsam',
    tooltip:
      'Jetsam / low-memory kill — iOS terminated the process under memory pressure, not a bug in that app alone.',
    long: 'iOS has no swap: under memory pressure the kernel (memorystatus) kills processes, largest-first. The JetsamEvent report lists every process and the kill reason (per-process-limit, vm-pageshortage, …) — there are no thread backtraces to symbolicate.',
    includes: 'Keeps low-memory kills.',
    whenToUse:
      'Apps that "crash" under load with low-memory log lines — read the Jetsam report, not just the log tail.',
  },
  panic: {
    id: 'panic',
    label: 'panic',
    tooltip: 'Kernel panic — the whole device went down or nearly did; always worth opening.',
    long: 'The kernel itself hit an unrecoverable state and the device rebooted. Unlike an app crash, a panic implicates hardware, drivers or the kernel — never just one app. Check the timestamp against unexpected reboots.',
    includes: 'Keeps kernel panics.',
    whenToUse: 'Any unexpected reboot — open the panic log first, then look for patterns.',
  },
  unknown: {
    id: 'unknown',
    label: '?',
    tooltip: 'Unclassified crash file — name has no crash-ish extension.',
    long: 'The file did not match any known crash pattern. It is kept so nothing is hidden, but it rarely carries a parseable header.',
    includes: 'Keeps unclassified files.',
    whenToUse: 'Only when hunting a missing file.',
  },
};

/**
 * One exception / termination / Jetsam pattern worth recognizing. `hint`
 * is the clickable filter text; `tooltip` stays the one-liner.
 *
 * Groups answer different questions:
 * - exception   — *how* it died (Mach exception + BSD signal).
 * - termination — *who* killed it (termination code, hex, from the reason).
 * - jetsam      — *why* memory pressure picked it (JetsamEvent reason).
 */
export type CrashSubtypeGroup = 'exception' | 'termination' | 'jetsam';

export interface CrashSubtype {
  hint: string;
  group: CrashSubtypeGroup;
  /** One-liner — chip `title` tooltip. */
  tooltip: string;
  /** What this pattern usually means (1–2 sentences). */
  what: string;
  /** What to do when you keep seeing it. */
  action: string;
}

export const CRASH_SUBTYPE_GROUPS: {
  id: CrashSubtypeGroup;
  label: string;
  question: string;
  tone: string;
}[] = [
  { id: 'exception', label: 'Exception', question: 'How did it die?', tone: 'is-error' },
  { id: 'termination', label: 'Termination code', question: 'Who killed it?', tone: 'is-warn' },
  { id: 'jetsam', label: 'Jetsam reason', question: 'Why was memory reclaimed?', tone: 'is-proc' },
];

export const CRASH_SUBTYPES: CrashSubtype[] = [
  {
    hint: 'EXC_CRASH (SIGABRT)',
    group: 'exception',
    tooltip:
      'Abort signal — unhandled language exception (e.g. NSException), failed assertion, or abort() called.',
    what: 'The classic crash: an Objective-C/Swift exception propagated without a handler, or code called abort(). Pairs with a Last Exception Backtrace naming the throwing frame.',
    action: 'Note the exception name, match app + date, reproduce the triggering action.',
  },
  {
    hint: 'EXC_CRASH (SIGKILL)',
    group: 'exception',
    tooltip: 'Killed by the system — watchdog, memory limit, or force-quit. Check the termination code.',
    what: 'The OS terminated the process: watchdog timeout, a resource limit, or the user force-quit. The termination code, not the signal, tells which.',
    action:
      'Read the Reason and look the hex code up under Termination code; no code usually means a force-quit.',
  },
  {
    hint: 'EXC_CRASH (SIGQUIT)',
    group: 'exception',
    tooltip: 'Quit by a managing process — e.g. a keyboard extension that used too much memory.',
    what: 'Another process with authority over this one ended it. Common for app extensions (keyboards, widgets) that exceeded their tighter limits.',
    action: 'If it is an extension, lighten it or remove it; the host app itself is usually fine.',
  },
  {
    hint: 'EXC_BAD_ACCESS (SIGSEGV)',
    group: 'exception',
    tooltip: 'Segmentation fault — invalid or out-of-bounds memory address.',
    what: 'The process touched memory it does not own: dangling pointer, native out-of-bounds index, or use-after-free.',
    action:
      'Needs the symbolicated backtrace — the crashing thread and binary image point at the faulty code.',
  },
  {
    hint: 'EXC_BAD_ACCESS (SIGBUS)',
    group: 'exception',
    tooltip: 'Bus error — misaligned address or pointer-authentication failure.',
    what: 'Like SIGSEGV but the address itself is malformed: misaligned access or an ARM pointer-authentication failure.',
    action: 'Same as SIGSEGV: symbolicate, then inspect the faulting thread.',
  },
  {
    hint: 'EXC_BREAKPOINT (SIGTRAP)',
    group: 'exception',
    tooltip: 'Breakpoint trap — violated requirement or Swift runtime trap (e.g. failed force-unwrap).',
    what: 'Swift traps (unexpected nil, out-of-range, failed cast) and explicit breakpoints surface here. In release builds it is almost always a language-level trap.',
    action: 'Look for the Swift trap message in the reason; match to the source line after symbolication.',
  },
  {
    hint: 'EXC_BAD_INSTRUCTION (SIGILL)',
    group: 'exception',
    tooltip: 'Illegal instruction — the CPU hit an instruction it cannot run.',
    what: 'Rare on iPhone (Swift traps show as SIGTRAP on arm64): corrupted code, a bad jump target, or an instruction the chip does not support.',
    action: 'One app repeating after an update points at that build — reinstall it or wait for a fix.',
  },
  {
    hint: 'EXC_GUARD',
    group: 'exception',
    tooltip: 'Guarded-resource violation — the process misused a protected file descriptor or Mach port.',
    what: 'The kernel guards some resources (e.g. a SQLite file descriptor) against being closed or reused by the wrong code. Touching one is fatal.',
    action: 'A developer bug in that app or framework — update the app; note the guard type in the report.',
  },
  {
    hint: 'EXC_RESOURCE',
    group: 'exception',
    tooltip: 'Resource limit exceeded — CPU time, memory, disk writes or wakeups (look for the subtype).',
    what: 'The OS flagged a runaway process. Most EXC_RESOURCE reports are non-fatal samples (.cpu_resource, .diskwrites_resource) — only *_FATAL subtypes kill.',
    action:
      'Read the subtype: CPU = hot loop; memory = pairs with Jetsam; disk writes = heavy logging/caching; wakeups = background timers.',
  },
  {
    hint: '0x8badf00d',
    group: 'termination',
    tooltip: 'Watchdog kill ("ate bad food") — the app hung at launch, resume or on the main thread.',
    what: 'The watchdog terminates apps that stop responding for too long. Namespace SPRINGBOARD or FRONTBOARD, code 0x8badf00d.',
    action:
      'Inspect what the main thread was doing — the backtrace shows where it was stuck (often network or disk on the main thread).',
  },
  {
    hint: '0xdead10cc',
    group: 'termination',
    tooltip: 'Deadlock kill ("dead lock") — held a file or SQLite lock while being suspended.',
    what: 'iOS suspends background apps; an app still holding a shared file lock (typically a SQLite database in an app group) is killed instead so it cannot block others.',
    action:
      'Usually harmless for the user — the app relaunches. Repeats mean that app’s background handling is buggy; update it.',
  },
  {
    hint: '0xc00010ff',
    group: 'termination',
    tooltip: 'Thermal kill ("cool off") — the device was too hot and this process was sacrificed.',
    what: 'The system ended the process to shed heat. It may not be the app’s fault — ambient heat, charging and heavy use all add up.',
    action:
      'Cool the phone, remove the case while charging, and see whether the kills stop. Pairs with ThermalEvent files.',
  },
  {
    hint: '0xbaaaaaad',
    group: 'termination',
    tooltip: 'Not a crash — a whole-system stackshot, usually from pressing side + volume buttons.',
    what: 'Someone (or a pocket) held the button combo that captures a sysdiagnose/stackshot. Nothing died.',
    action: 'Ignore unless you were trying to capture a hang — then it is exactly the file you want.',
  },
  {
    hint: '0xbad22222',
    group: 'termination',
    tooltip: 'VoIP app resumed too often — the system killed it for waking constantly.',
    what: 'A calling app (VoIP) was relaunched in the background more often than allowed.',
    action: 'Update or reinstall that calling app; check its background-refresh settings.',
  },
  {
    hint: '0xbaadca11',
    group: 'termination',
    tooltip: 'VoIP push without a call ("bad call") — the app got a call push but never showed a call.',
    what: 'Apps receiving VoIP pushes must report an incoming call. One that does not is terminated (and eventually loses VoIP pushes).',
    action: 'An app bug — update that calling app. Nothing to fix on the device.',
  },
  {
    hint: 'per-process-limit',
    group: 'jetsam',
    tooltip: 'The process crossed its own resident-memory limit.',
    what: 'The most common Jetsam cause for one app: it grew past its per-process ceiling and was killed, even if the device had free memory elsewhere.',
    action:
      'That app is too heavy — close its big views, update it; rpages × pageSize (usually 16384) = bytes used.',
  },
  {
    hint: 'vm-pageshortage',
    group: 'jetsam',
    tooltip: 'System-wide free-page shortage; background kills protect the foreground app.',
    what: 'The whole device ran short of free pages, so the system reclaimed background processes to keep the foreground app alive. The victim is usually not the cause.',
    action: 'Check largestProcess: whichever app is hungriest is the one to blame.',
  },
  {
    hint: 'vnode-limit',
    group: 'jetsam',
    tooltip: 'Too many open files system-wide — kills free vnodes, not the culprit.',
    what: 'The kernel ran out of file handles (vnodes). Processes are killed to release them; the one that opened too many may survive.',
    action: 'Rare. Restart the phone; if it repeats, look for a sync/backup app that keeps many files open.',
  },
  {
    hint: 'highwater',
    group: 'jetsam',
    tooltip: 'A system daemon exceeded its expected footprint.',
    what: 'Daemons have a high-water mark; crossing it makes them eligible for termination. They relaunch on demand.',
    action: 'Ignore singles. The same daemon every day hints at an iOS bug — keep iOS updated.',
  },
  {
    hint: 'fc-thrashing',
    group: 'jetsam',
    tooltip: 'File-cache thrashing — mapped files churned too fast.',
    what: 'Memory-mapped file pages were evicted and re-read faster than the system tolerates.',
    action: 'Usually during heavy media/photo work with low free storage — free up space.',
  },
  {
    hint: 'jettisoned',
    group: 'jetsam',
    tooltip: 'Jettisoned for another reason — neither per-process nor page-shortage.',
    what: 'A generic memory-pressure kill. The process table still shows who was large at the time.',
    action: 'Treat as memory pressure: check largestProcess and neighbouring reasons.',
  },
];

/**
 * Report verdict — the first thing a user wants to know: do I care?
 * - noise: expected bookkeeping; ignore unless something is actually wrong.
 * - watch: fine once; a pattern (same name, many days) is a lead.
 * - open:  always worth opening — the device or an app really went down.
 */
export type ReportVerdict = 'noise' | 'watch' | 'open';

export const REPORT_VERDICTS: Record<ReportVerdict, { label: string; tooltip: string; tone: string }> = {
  noise: {
    label: 'Usually noise',
    tooltip:
      'Expected bookkeeping or a diagnostic sample — nothing died. Ignore unless you have a matching symptom.',
    tone: 'is-ok',
  },
  watch: {
    label: 'Watch for repeats',
    tooltip: 'One file is normal. The same name over several days, or next to a symptom, is a lead.',
    tone: 'is-warn',
  },
  open: {
    label: 'Worth opening',
    tooltip: 'Something really went down — open it and check the date against what you saw.',
    tone: 'is-error',
  },
};

export type ReportGroupId = 'crash' | 'resource' | 'device' | 'housekeeping';

export const REPORT_GROUPS: { id: ReportGroupId; label: string; blurb: string }[] = [
  {
    id: 'crash',
    label: 'Crashes',
    blurb: 'A process died. These carry an exception, a reason and backtraces.',
  },
  {
    id: 'resource',
    label: 'Resource & hang samples',
    blurb: 'A process used too much CPU, disk or looked stuck. It usually kept running.',
  },
  {
    id: 'device',
    label: 'Memory, panics & reboots',
    blurb: 'The whole device was under pressure or went down — never just one app.',
  },
  {
    id: 'housekeeping',
    label: 'System housekeeping',
    blurb: 'Logs iOS writes for itself (updates, analytics, Wi-Fi). Not crashes at all.',
  },
];

/**
 * Report names in the crash store. `filter` is the clickable text placed
 * in the filter box (matches filename, app, exception, reason); `match`
 * recognizes the report from its filename so each row can say what it is.
 * Kind is where the file lands in freetunes' own kind filter. First match
 * wins, so specific names come before the generic app-crash fallback.
 *
 * Sources: Apple "Interpreting the JSON format of a crash report"
 * (bug_type 309 crash / 288 stackshot, two JSON objects), Apple
 * "Identifying high-memory use with Jetsam event reports" (bug_type 298,
 * process table + reason + largestProcess, no backtrace), Apple
 * "Understanding the exception types in a crash report" (EXC_RESOURCE
 * subtypes, non-fatal CPU / disk-write reports, termination codes),
 * Apple Support Community first-line samples (panic-full bug_type 210
 * with panicString, ResetCounter bug_type 115 with Reset/Boot-failure
 * counts), and file names seen in real crash stores.
 */
export interface CommonCrashReport {
  /** Display name (parsed app name). */
  name: string;
  /** Text placed in the filter box when clicked ('' = not filterable). */
  filter: string;
  /** Recognizes this report from its filename. */
  match: RegExp;
  kind: CrashKindId;
  group: ReportGroupId;
  verdict: ReportVerdict;
  /** One-liner — chip `title` tooltip. */
  tooltip: string;
  /** What this report is (1–2 sentences). */
  what: string;
  /** What to do when you keep seeing it. */
  action: string;
}

export const COMMON_CRASH_REPORTS: CommonCrashReport[] = [
  // ── Resource & hang samples ────────────────────────────────────────
  {
    name: '*.cpu_resource',
    filter: '.cpu_resource',
    match: /\.cpu_resource/i,
    kind: 'crash',
    group: 'resource',
    verdict: 'noise',
    tooltip:
      'CPU-limit sample (EXC_RESOURCE CPU) — the process burned too much CPU over a window; usually not killed.',
    what: 'The process used more CPU than allowed over a time window (e.g. 50% for 3 minutes), so iOS sampled its threads. "Action taken: none" in the report means it kept running. Apple daemons (backupd, duetexpertd, ospredictiond) do this after updates, restores and overnight indexing.',
    action:
      'Ignore daemon ones after an update or restore — they settle within a day or two. A third-party app repeating daily is draining battery: update it or restrict its Background App Refresh.',
  },
  {
    name: '*.diskwrites_resource',
    filter: '.diskwrites_resource',
    match: /\.diskwrites_resource/i,
    kind: 'crash',
    group: 'resource',
    verdict: 'noise',
    tooltip:
      'Disk-write sample (EXC_RESOURCE I/O) — the process wrote more than its daily flash budget; not killed.',
    what: 'The process wrote more data to storage than iOS budgets for a day (roughly 1 GB per 24 h). It is a warning sample, not a crash — the app kept running. Common for apps with big caches (Instagram, TikTok) and for on-device ML/speech models.',
    action:
      'Nothing to do for occasional ones. If one app shows up every day, clear its cache (offload + reinstall) and keep an eye on free storage.',
  },
  {
    name: '*.wakeups_resource',
    filter: '.wakeups_resource',
    match: /\.wakeups_resource/i,
    kind: 'crash',
    group: 'resource',
    verdict: 'watch',
    tooltip: 'Wakeups sample (EXC_RESOURCE WAKEUPS) — the process woke the CPU too often in the background.',
    what: 'The process woke the CPU more times per second than allowed (timers, polling, network retries). It kept running, but constant wakeups stop the phone sleeping.',
    action: 'A third-party app here is a battery drain — turn off its Background App Refresh or update it.',
  },
  {
    name: 'stacks+<process>',
    filter: 'stacks+',
    match: /^stacks[+-]/i,
    kind: 'crash',
    group: 'resource',
    verdict: 'noise',
    tooltip:
      'Stackshot (bug_type 288) — a snapshot of every thread, requested because the named process looked stalled.',
    what: 'A stackshot: iOS froze all threads for an instant and recorded them, usually because the named service (e.g. audiomxd for audio) reported a stall or hang. Nothing crashed — there is no exception.',
    action:
      'Ignore singles. If you noticed the matching symptom at that minute (audio glitch, frozen UI), that file shows what the system was busy with.',
  },
  {
    name: 'ThermalEvent',
    filter: 'ThermalEvent',
    match: /^thermal/i,
    kind: 'crash',
    group: 'resource',
    verdict: 'watch',
    tooltip: 'Thermal snapshot — the device got hot and iOS sampled what was running; not a fatal crash.',
    what: 'The system sampled all threads under thermal pressure. Like Jetsam it describes the device, not one dead process — there is little to symbolicate.',
    action:
      'Ignore singles. Clusters with hot-device log lines (thermal, throttle) mean heat or sustained load — cool down, close heavy apps, re-test cold.',
  },
  // ── Memory, panics & reboots ───────────────────────────────────────
  {
    name: 'JetsamEvent',
    filter: 'JetsamEvent',
    match: /jetsam|lowmemory|low-memory/i,
    kind: 'jetsam',
    group: 'device',
    verdict: 'watch',
    tooltip:
      'Low-memory system report (bug_type 298) — iOS killed processes under memory pressure, not one app crashing.',
    what: 'A device-wide memory snapshot: every process with its page count, the kill reason on the jettisoned process only, and largestProcess naming the hungriest one. There is no thread backtrace to symbolicate.',
    action:
      'Read the Reason (per-process-limit = that app grew too big; vm-pageshortage = victim, check largestProcess), then free memory or lighten the hungriest app.',
  },
  {
    name: 'panic-full',
    filter: 'panic',
    match: /panic/i,
    kind: 'panic',
    group: 'device',
    verdict: 'open',
    tooltip: 'Kernel panic (bug_type 210) — the whole device went down; the panicString names the subsystem.',
    what: 'The kernel hit an unrecoverable state and rebooted. The report carries a panicString (first line is the verdict), kernel backtrace and loaded kexts — never one app’s bug. panic-base files are a shorter record of the same event.',
    action:
      'Match the timestamp against unexpected reboots, read the first panicString line (SMC/sensor lines implicate flexes and battery), and treat repeats as hardware until proven otherwise.',
  },
  {
    name: 'ResetCounter',
    filter: 'ResetCounter',
    match: /reset[-_]?count/i,
    kind: 'panic',
    group: 'device',
    verdict: 'open',
    tooltip:
      'Unexpected reboot without a panic (bug_type 115) — Reset count + Boot failure count, no panicString.',
    what: 'The device rebooted but left no kernel panic behind, so the log records reset/boot-failure counts and boot faults instead. Common after a forced restart or a power cut.',
    action:
      'A single file after you force-restarted is noise. Repeats with no panic-full alongside mean unstable power/boot — check battery health, cable/charger, and update iOS.',
  },
  {
    name: 'LowBatteryLog',
    filter: 'LowBattery',
    match: /lowbattery/i,
    kind: 'crash',
    group: 'device',
    verdict: 'watch',
    tooltip:
      'Low-battery shutdown record — the phone turned itself off because the battery could not hold up.',
    what: 'Written when iOS shuts down for critically low battery. Expected when you really ran it flat; suspicious when the percentage still showed plenty.',
    action:
      'If it shut down above ~20%, check Settings → Battery → Battery Health; sudden shutdowns mean a worn battery.',
  },
  // ── System housekeeping ────────────────────────────────────────────
  {
    name: 'OTAUpdate',
    filter: 'OTAUpdate',
    match: /otaupdate|softwareupdate/i,
    kind: 'crash',
    group: 'housekeeping',
    verdict: 'noise',
    tooltip: 'Software-update log — the iOS OTA pipeline (softwareupdated), not a crash.',
    what: 'Files from the over-the-air update machinery checking, downloading or preparing iOS. A burst of them (×10 in an hour) while an update downloads or retries is expected bookkeeping.',
    action:
      'If Settings → General → Software Update succeeds, ignore them. If updates fail, free storage, fix network, retry — then check whether new ones stop appearing.',
  },
  {
    name: 'Analytics',
    filter: 'Analytics',
    match: /^analytics/i,
    kind: 'unknown',
    group: 'housekeeping',
    verdict: 'noise',
    tooltip:
      'Daily analytics summary (.ips.ca.synced) — shared with Apple when "Share iPhone Analytics" is on.',
    what: 'A once-a-day roll-up of usage and diagnostics counters. Not a crash and not about any one app.',
    action:
      'Ignore. Settings → Privacy & Security → Analytics & Improvements controls whether they are made.',
  },
  {
    name: 'xp_amp_app_usage_dnu',
    filter: 'xp_amp',
    match: /xp_amp/i,
    kind: 'crash',
    group: 'housekeeping',
    verdict: 'noise',
    tooltip: 'App Store usage analytics — app-usage counters, not a crash.',
    what: 'Periodic App Store / app-usage statistics written by the system.',
    action: 'Ignore.',
  },
  {
    name: 'WiFiLQMMetrics',
    filter: 'WiFiLQM',
    match: /wifilqm/i,
    kind: 'crash',
    group: 'housekeeping',
    verdict: 'noise',
    tooltip: 'Wi-Fi link-quality metrics — signal/throughput statistics, not a crash.',
    what: 'The Wi-Fi stack periodically records link quality (signal, retries, throughput).',
    action: 'Ignore, unless you are chasing Wi-Fi drops — then the timestamps show when the link was poor.',
  },
  // ── Crashes ────────────────────────────────────────────────────────
  {
    name: 'SpringBoard',
    filter: 'SpringBoard',
    match: /^springboard/i,
    kind: 'crash',
    group: 'crash',
    verdict: 'open',
    tooltip: 'Home-screen / app-launcher crash — SpringBoard died and the UI restarted.',
    what: 'SpringBoard owns the home screen, app launching and the watchdog that kills hung apps (0x8badf00d). When it dies you see a brief black screen with a spinner.',
    action:
      'Note the iOS version and what you were doing (launching which app?). One is noise; repeats mean system instability — update iOS, then consider a settings reset.',
  },
  {
    name: 'backboardd',
    filter: 'backboardd',
    match: /^backboardd/i,
    kind: 'crash',
    group: 'crash',
    verdict: 'open',
    tooltip: 'Touch / display server crash — backboardd feeds touch events to the screen.',
    what: 'A core system daemon between the touchscreen/display and apps. Crashes here blank or freeze touch rather than killing one app.',
    action:
      'One file after a hard knock or deep discharge is noise; repeats with touch freezes point at digitizer/display hardware or a bad reboot — back up, update iOS, re-test.',
  },
  {
    name: 'ExcUserFault_<process>',
    filter: 'ExcUserFault',
    match: /excuserfault/i,
    kind: 'crash',
    group: 'crash',
    verdict: 'watch',
    tooltip:
      'Simulated crash — iOS recorded a serious fault (e.g. a guard violation) but let the process live.',
    what: 'The OS captured a crash-style report for a bug it chose not to kill the process over. Useful to the developer; you probably noticed nothing.',
    action: 'Ignore unless the same app also crashes for real — then send both to the developer.',
  },
  {
    name: 'App / daemon crash',
    filter: '',
    match: /./,
    kind: 'crash',
    group: 'crash',
    verdict: 'watch',
    tooltip: 'A normal crash report (bug_type 309) — exception + termination reason + thread backtraces.',
    what: 'A process died: an app (Instagram, WhatsApp) or an Apple daemon (names ending in d, or like localspeechrecognition). The Exception says how, the Reason says who killed it, and the faulting thread says where.',
    action:
      'Match app + date, read Exception and Reason, reproduce the triggering action. One app repeating is a lead; an Apple daemon repeating after an update usually settles with the next iOS release.',
  },
];

/** Which common report a crash file is, from its filename (never null —
 *  the generic app-crash entry is the fallback). */
export function matchCrashReport(filename: string): CommonCrashReport {
  const base = (filename || '').split('/').pop() || '';
  return (
    COMMON_CRASH_REPORTS.find((r) => r.match.test(base)) ??
    COMMON_CRASH_REPORTS[COMMON_CRASH_REPORTS.length - 1]
  );
}

/** How `.ips` files work, in one paragraph (help intro tooltip). */
export const IPS_GUIDE =
  'Since iOS 15 crash reports are JSON (.ips): line 1 is metadata (bug_type, OS, name), ' +
  'the rest is the report. freetunes parses SpringBoard-2026-09-10.ips → app SpringBoard, ' +
  'date 2026-09-10 from the filename, kind from the real bug_type first ' +
  '(309 crash, 298 JetsamEvent, 210 panic-full, 115 ResetCounter, 288 stackshot) with the ' +
  'filename as fallback, and exception / reason / OS from the first 64KB — locally, never uploaded. ' +
  'Resource samples (.cpu_resource, .diskwrites_resource) and stackshots (stacks+…) are warnings, ' +
  'not deaths: the process usually kept running. ' +
  'Jetsam reports (298) carry a process table instead of backtraces; panic-full (210) carries a ' +
  'panicString; ResetCounter (115) carries reset/boot-failure counts; all three have no Mach exception by design.';

/** Tooltip for a kind pill: why this color. */
export function crashKindTooltip(kind: string): string {
  const k = (kind || 'crash').toLowerCase() as CrashKindId;
  const meta = CRASH_KINDS[k] ?? CRASH_KINDS.crash;
  return `${meta.label} — ${meta.tooltip}`;
}

/** Short "what it means" line for an expanded row: exception/reason
 *  first (the header is the evidence), then the report name from the
 *  filename — so samples with no exception (.cpu_resource, OTAUpdate,
 *  stacks+…) still explain themselves. */
export function crashMeaning(exception: string, reason: string, filename = ''): string {
  const fromHeader = crashHeaderMeaning(exception, reason);
  if (fromHeader) return fromHeader;
  return filename ? matchCrashReport(filename).what : '';
}

function crashHeaderMeaning(exception: string, reason: string): string {
  const exc = (exception || '').toUpperCase();
  const rsn = (reason || '').toLowerCase();
  const code = CRASH_SUBTYPES.find((s) => s.group === 'termination' && rsn.includes(s.hint));
  if (code && code.hint !== '0x8badf00d') return `${code.tooltip} ${code.action}`;
  if (rsn.includes('reset count') || rsn.includes('boot failure'))
    return 'Unexpected reboot without a panic (ResetCounter): the device went down but left no panicString. Singles after a forced restart are noise; repeats mean unstable power/boot.';
  if (rsn.includes('8badf00d') || rsn.includes('watchdog'))
    return 'Watchdog kill: the app hung and SpringBoard terminated it (0x8badf00d). The main-thread backtrace shows where it was stuck.';
  if (exc.includes('SIGKILL'))
    return 'Killed by the system: watchdog, resource limit or force-quit. The termination code in the reason says which; no code usually means a force-quit.';
  if (exc.includes('SIGQUIT'))
    return 'Quit by a managing process — typically an app extension (keyboard, widget) over its tighter limits. The host app is usually fine.';
  if (exc.includes('GUARD'))
    return 'Guarded-resource violation: the process misused a protected file descriptor or Mach port. A developer bug — update the app.';
  if (exc.includes('SIGABRT') || exc.includes('EXC_CRASH'))
    return 'Aborted: usually an unhandled exception or failed assertion. The Last Exception Backtrace names the throwing frame.';
  if (exc.includes('SIGSEGV') || exc.includes('SIGBUS') || exc.includes('BAD_ACCESS'))
    return 'Bad memory access: the process touched an address it does not own. Symbolicate the crashing thread.';
  if (exc.includes('BREAKPOINT') || exc.includes('SIGTRAP') || exc.includes('SIGILL'))
    return 'Trap: a Swift runtime trap or violated requirement. Look for the trap message in the reason.';
  if (exc.includes('RESOURCE'))
    return 'Resource limit: the OS stopped a runaway process. The subtype names the exhausted resource.';
  if (rsn.includes('per-process-limit') || rsn.includes('vm-pageshortage') || rsn.includes('jetsam'))
    return 'Low-memory kill: Jetsam freed this process under pressure. Check the Jetsam process table, not a backtrace.';
  if (exc.includes('PANIC') || rsn.includes('panic'))
    return 'Kernel panic: the whole device went down. Match the timestamp against unexpected reboots.';
  return '';
}
