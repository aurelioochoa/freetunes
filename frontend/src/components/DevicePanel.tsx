import { useState } from 'react';
import type { Device } from '../api';
import { describeProduct } from '../devices';
import DevModeControls from './DevModeControls';

function gb(bytes: number): string {
  return `${(bytes / 1e9).toFixed(1)} GB`;
}

/** Backend-normalized `#rrggbb`, or '' when unknown — same guard as the header. */
function colorHex(device: Device): string {
  const raw = device.device_color_hex?.trim() ?? '';
  return /^#[0-9a-f]{6}$/i.test(raw) ? raw.toLowerCase() : '';
}

function batteryState(device: Device): { label: string; sub: string } {
  if (device.battery_pct < 0)
    return { label: 'Unknown', sub: 'Battery not reported — unlock the iPhone and keep it awake.' };
  if (device.battery_pct >= 100) return { label: 'Full', sub: '100% — unplug to preserve long-term health.' };
  const base = `${device.battery_pct}%`;
  if (!device.battery_charging) return { label: base, sub: 'Not charging' };
  if (device.battery_eta_min == null) return { label: base, sub: 'Charging…' };
  return { label: base, sub: `Charging · ~${device.battery_eta_min} min to full` };
}

/** `kCTSIMSupportSIMStatusReady` → `Ready`; other constants prettified, "" stays unknown. */
function simStatusLabel(raw: string): string {
  const s = (raw || '').trim();
  if (!s) return '';
  if (s === 'kCTSIMSupportSIMStatusReady') return 'Ready';
  if (s === 'kCTSIMSupportSIMStatusOperatorLocked') return 'SIM locked';
  return (
    s
      .replace(/^kCTSIMSupportSIMStatus/, '')
      .replace(/([a-z])([A-Z])/g, '$1 $2')
      .trim() || s
  );
}

/** SIM-tray state, e.g. `kCTSIMSupportSIMTrayInsertedWithSIM` → `SIM inserted`. */
function trayLabel(raw: string): string {
  const s = (raw || '').trim();
  if (!s) return '';
  if (s.includes('InsertedWithSIM')) return 'SIM inserted';
  return (
    s
      .replace(/^kCTSIMSupportSIMTray/, '')
      .replace(/([a-z])([A-Z])/g, '$1 $2')
      .trim() || s
  );
}

/** ISO alpha-2 → flag emoji via regional indicators; "" when not a valid code
 *  (systems without an emoji font fall back to the two letters — still clear). */
function flagForIso(iso: string): string {
  const s = (iso || '').trim().toUpperCase();
  if (!/^[A-Z]{2}$/.test(s)) return '';
  return String.fromCodePoint(...[...s].map((c) => 127397 + c.charCodeAt(0)));
}

/** Carrier lock in Apple's own terms (support.apple.com/109316): USB can only
 *  prove the locked case — a Ready SIM may still belong to the locking carrier,
 *  so "No SIM restrictions" is never claimed from here. Every state points at
 *  the only definitive check: the iPhone itself. */
function carrierLockInfo(raw: string): { value: string; title: string; locked: boolean } {
  const s = (raw || '').trim();
  if (s === 'kCTSIMSupportSIMStatusOperatorLocked')
    return {
      value: 'SIM locked',
      locked: true,
      title:
        'Only its carrier’s SIM works — only the carrier can unlock it, Apple can’t. Confirm on the iPhone: Settings → General → About → Carrier Lock.',
    };
  if (s === 'kCTSIMSupportSIMStatusReady')
    return {
      value: 'Check on iPhone',
      locked: false,
      title:
        'Carrier lock can only be checked on the iPhone itself: Settings → General → About → Carrier Lock. “No SIM restrictions” there means unlocked (SIM-free) — USB can’t determine this.',
    };
  return {
    value: '—',
    locked: false,
    title:
      'Not reported — unlock and trust the iPhone, then check Settings → General → About → Carrier Lock there.',
  };
}

/** M/F/N/P → retail/refurbished/replacement/personalized (mirrors backend diagnostics). */
function modelOrigin(modelNumber: string): string {
  switch ((modelNumber || '').trim().charAt(0).toUpperCase()) {
    case 'M':
      return 'sold new at retail';
    case 'F':
      return 'refurbished by Apple';
    case 'N':
      return 'service replacement unit';
    case 'P':
      return 'personalized (engraved) at purchase';
    default:
      return '';
  }
}

export default function DevicePanel({ device }: { device: Device | null }) {
  const [copied, setCopied] = useState(false);

  if (!device) {
    return (
      <div className="ft-table">
        <div className="ft-empty ft-dp-empty">
          <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
            <rect x="4" y="1.5" width="8" height="13" rx="2" />
            <path d="M7 12.5h2" strokeLinecap="round" />
          </svg>
          <strong>No iPhone connected</strong>
          <p>
            This panel fills in by itself — specs, model number, SIM, storage, battery and battery health,
            live from the phone.
          </p>
          <ol className="ft-dp-steps">
            <li>
              <strong>Plug in</strong> with a USB cable
            </li>
            <li>
              <strong>Unlock</strong> the iPhone
            </li>
            <li>
              <strong>Tap Trust</strong> on the phone
            </li>
          </ol>
        </div>
      </div>
    );
  }

  const used = Math.max(0, device.storage_total - device.storage_available);
  const pct = device.storage_total ? Math.min(100, Math.round((used / device.storage_total) * 100)) : 0;
  const hasStorage = device.storage_total > 0;
  const free = Math.max(0, device.storage_available);
  const storageState = !hasStorage ? 'unknown' : pct >= 95 ? 'full' : pct >= 85 ? 'tight' : 'ok';

  const batt = batteryState(device);
  const hasBattery = device.battery_pct >= 0;
  const battPct = hasBattery ? Math.max(0, Math.min(100, device.battery_pct)) : 0;
  const battState = !hasBattery
    ? 'unknown'
    : device.battery_pct < 20 && !device.battery_charging
      ? 'low'
      : device.battery_charging
        ? 'charging'
        : 'ok';

  const hasHealth = device.battery_health_pct >= 0;
  const healthPct = hasHealth ? Math.max(0, Math.min(100, device.battery_health_pct)) : 0;
  const healthState = !hasHealth ? 'unknown' : device.battery_health_pct < 80 ? 'service' : 'ok';
  const healthMeta = [
    device.battery_cycle_count >= 0 ? `${device.battery_cycle_count} cycles` : '',
    device.battery_max_mah > 0 && device.battery_design_mah > 0
      ? `${device.battery_max_mah.toLocaleString()} of ${device.battery_design_mah.toLocaleString()} mAh`
      : '',
  ]
    .filter(Boolean)
    .join(' · ');

  const simLabel = simStatusLabel(device.sim_status);
  const tray = trayLabel(device.sim_tray);
  const statusValue = simLabel || tray || '—';
  const lock = carrierLockInfo(device.sim_status);
  const hasSim = !!(
    device.sim_status ||
    device.sim_tray ||
    device.carrier ||
    device.phone_number ||
    device.iccid ||
    device.imsi ||
    device.imei ||
    device.imei2
  );
  const simPillState = !hasSim
    ? 'unknown'
    : simLabel === 'Ready'
      ? 'ready'
      : lock.locked
        ? 'locked'
        : 'other';
  const simPillText = !hasSim ? '○ UNKNOWN' : simLabel ? `● ${simLabel.toUpperCase()}` : '● PRESENT';
  const plmn = device.mcc && device.mnc ? `${device.mcc} · ${device.mnc}` : '—';
  const flag = flagForIso(device.country_iso);
  const idRows: [string, string][] = [];
  if (device.phone_number) idRows.push(['Phone number', device.phone_number]);
  if (device.iccid) idRows.push(['ICCID', device.iccid]);
  if (device.imsi) idRows.push(['IMSI', device.imsi]);
  if (device.imei2) {
    if (device.imei) idRows.push(['IMEI 1', device.imei]);
    idRows.push(['IMEI 2', device.imei2]);
  } else if (device.imei) {
    idRows.push(['IMEI', device.imei]);
  }

  async function copyUdid() {
    try {
      await navigator.clipboard.writeText(device!.udid);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      /* clipboard unavailable */
    }
  }

  const friendly = device.product_type ? describeProduct(device.product_type) : '';
  const finishHex = colorHex(device);
  const finishName = device.device_color?.trim() || device.device_color_hex?.trim() || '';
  const heroSub = [
    friendly || device.model_number || 'iPhone',
    device.ios_version !== 'unknown'
      ? `iOS ${device.ios_version}${device.build ? ` (${device.build})` : ''}`
      : device.build || '',
    device.hardware || '',
  ]
    .filter(Boolean)
    .join(' · ');
  const origin = modelOrigin(device.model_number);
  const modelLetter = (device.model_number || '').trim().charAt(0).toUpperCase();
  const aboutRows: [string, string, string?][] = [
    [
      'Model',
      friendly || device.model_number || '—',
      'Marketing name + Apple hardware ID for firmware lookups',
    ],
    [
      'Model number',
      device.model_number || '—',
      origin
        ? `Starts with ${modelLetter} — ${origin} (see Diagnostics → Verification)`
        : 'Region + finish code, e.g. MYW33ZD/A',
    ],
    [
      'iOS',
      device.ios_version !== 'unknown' || device.build
        ? `${device.ios_version}${device.build ? ` (${device.build})` : ''}`
        : '—',
      'Live from lockdownd',
    ],
    [
      'Finish',
      finishName || '—',
      finishHex ? `Hardware finish, live from your iPhone: ${finishName}` : undefined,
    ],
    ['Serial', device.serial || '—', undefined],
    ['Chip platform', device.hardware || '—', undefined],
  ];

  return (
    <div className="ft-panel ft-device-panel">
      <div className="ft-dp-hero">
        <div className="ft-dp-identity">
          {finishHex ? (
            <span className="ft-dp-dot" style={{ background: finishHex }} aria-hidden="true" />
          ) : (
            <span className="ft-dp-dot is-placeholder" aria-hidden="true">
              
            </span>
          )}
          <div className="ft-dp-titleblock">
            <h2>{device.name || 'iPhone'}</h2>
            <p>{heroSub || 'Connected over USB'}</p>
          </div>
        </div>
        <div className="ft-dp-status">
          <span
            className={`ft-chip ${device.trusted ? 'is-trusted' : 'is-untrusted'}`}
            title={
              device.trusted
                ? 'This computer is paired — sync and file access work'
                : 'Pairing missing — tap Trust on the phone'
            }
          >
            {device.trusted ? 'Trusted ✓' : 'Not trusted'}
          </span>
          {hasBattery && (
            <span
              className={`ft-chip${device.battery_charging ? ' charging' : ''}`}
              title="Battery status, live from your iPhone"
            >
              <span aria-hidden="true">
                {device.battery_pct >= 100 ? '🔋' : device.battery_charging ? '⚡' : '🔋'}
              </span>{' '}
              {batt.label}
            </span>
          )}
        </div>
      </div>
      <div className="ft-dp-grid">
        <section className="ft-dp-card is-about" aria-label="About this iPhone">
          <h3>About</h3>
          <div className="ft-specs">
            {aboutRows.map(([k, v, title]) => (
              <div className="ft-spec" key={k}>
                <span>{k}</span>
                <strong className={k === 'Serial' ? 'ft-mono' : undefined} title={title}>
                  {v}
                </strong>
              </div>
            ))}
            <div className="ft-spec ft-dp-udid">
              <span>UDID</span>
              <div className="ft-dp-udid-row">
                <strong
                  className="ft-mono"
                  title="Unique device identifier — used for backups and developer tools"
                >
                  {device.udid || '—'}
                </strong>
                {device.udid && (
                  <button className="ft-icon-btn sm" onClick={copyUdid} aria-label="Copy UDID to clipboard">
                    {copied ? 'Copied ✓' : 'Copy'}
                  </button>
                )}
              </div>
              <span className="ft-sr-only" aria-live="polite">
                {copied ? 'UDID copied' : ''}
              </span>
            </div>
          </div>
        </section>
        <section className="ft-dp-card" aria-label="Storage">
          <div className="ft-dp-card-head">
            <h3>Storage</h3>
            <span className={`ft-livepill is-storage is-${storageState}`} aria-hidden="true">
              {storageState === 'unknown'
                ? '○ UNKNOWN'
                : storageState === 'full'
                  ? '● ALMOST FULL'
                  : storageState === 'tight'
                    ? '● GETTING FULL'
                    : '● HEALTHY'}
            </span>
          </div>
          {hasStorage ? (
            <>
              <div className="ft-dp-big ft-num">
                {gb(used)} <small>of {gb(device.storage_total)} used</small>
              </div>
              <div
                className="ft-bar ft-dp-bar"
                role="progressbar"
                aria-label="iPhone storage used"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={pct}
                aria-valuetext={`${pct}% used, ${gb(free)} free`}
              >
                <i data-state={storageState} style={{ width: `${pct}%` }} />
              </div>
              <p className="ft-dp-sub ft-num">
                {gb(free)} free · {pct}% used
              </p>
              <p className="ft-hint">Matches Settings → General → iPhone Storage (AFC FSFreeBytes).</p>
            </>
          ) : (
            <>
              <div className="ft-dp-big">—</div>
              <p className="ft-dp-sub">Storage not reported — unlock the iPhone and tap Trust.</p>
            </>
          )}
        </section>
        <section className="ft-dp-card" aria-label="Battery">
          <div className="ft-dp-card-head">
            <h3>Battery</h3>
            <span className={`ft-livepill is-battery is-${battState}`} aria-hidden="true">
              {!hasBattery
                ? '○ UNKNOWN'
                : battState === 'low'
                  ? '● LOW'
                  : battState === 'charging'
                    ? '● CHARGING'
                    : device.battery_pct >= 100
                      ? '● FULL'
                      : '● HEALTHY'}
            </span>
          </div>
          <div className="ft-dp-big ft-num">{batt.label}</div>
          {hasBattery && (
            <div
              className="ft-bar ft-dp-bar"
              role="progressbar"
              aria-label="iPhone battery level"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={battPct}
              aria-valuetext={batt.sub}
            >
              <i data-state={battState} style={{ width: `${battPct}%` }} />
            </div>
          )}
          <p className="ft-dp-sub">{batt.sub}</p>
          {battState === 'low' && (
            <p className="ft-warn">Low battery — plug in before a long sync or backup.</p>
          )}
          <div className="ft-dp-health">
            <div className="ft-dp-health-head">
              <span>Battery health</span>
              <strong className="ft-num">{hasHealth ? `${device.battery_health_pct}%` : 'Unknown'}</strong>
            </div>
            {hasHealth ? (
              <>
                <div
                  className="ft-bar ft-dp-bar sm"
                  role="progressbar"
                  aria-label="iPhone battery health"
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={healthPct}
                  aria-valuetext={
                    healthMeta
                      ? `${device.battery_health_pct}% health, ${healthMeta}`
                      : `${device.battery_health_pct}% health`
                  }
                >
                  <i data-state={healthState} style={{ width: `${healthPct}%` }} />
                </div>
                {healthMeta && <p className="ft-dp-sub ft-num">{healthMeta}</p>}
                {healthState === 'service' && (
                  <p className="ft-warn">
                    Below Apple&apos;s 80% threshold — consider a battery replacement.
                  </p>
                )}
              </>
            ) : (
              <p className="ft-dp-sub">Health not reported — trust the iPhone and keep it awake.</p>
            )}
          </div>
        </section>
        <section className="ft-dp-card is-wide" aria-label="SIM">
          <div className="ft-dp-card-head">
            <h3>SIM</h3>
            <span className={`ft-livepill is-sim is-${simPillState}`} aria-hidden="true">
              {simPillText}
            </span>
          </div>
          <div className="ft-specs">
            <div className="ft-spec">
              <span>Status</span>
              <strong title={device.sim_status || device.sim_tray || undefined}>{statusValue}</strong>
            </div>
            <div className="ft-spec">
              <span>Carrier lock</span>
              <strong title={lock.title}>{lock.value}</strong>
            </div>
            <div className="ft-spec">
              <span>Network</span>
              <strong title={plmn !== '—' ? `Registered network — PLMN ${plmn}` : 'Carrier not reported'}>
                {device.carrier || '—'}
              </strong>
            </div>
            <div className="ft-spec">
              <span>Country</span>
              <strong title={device.mcc ? `Mobile Country Code ${device.mcc}` : undefined}>
                {flag ? `${flag} ${device.country}` : device.country || '—'}
              </strong>
            </div>
            <div className="ft-spec">
              <span>PLMN</span>
              <strong
                className="ft-num"
                title="Mobile Country Code · Mobile Network Code — the registered network"
              >
                {plmn}
              </strong>
            </div>
            {idRows.map(([k, v]) => (
              <div className="ft-spec" key={k}>
                <span>{k}</span>
                <strong className="ft-mono">{v}</strong>
              </div>
            ))}
          </div>
          {idRows.length === 0 && (
            <p className="ft-dp-sub">
              No SIM identifiers readable over USB — unlock, trust, and keep the iPhone awake.
            </p>
          )}
          {lock.locked && (
            <p className="ft-warn">SIM locked to its carrier — only that carrier can unlock it.</p>
          )}
        </section>
      </div>
      <DevModeControls udid={device.udid} />
    </div>
  );
}
