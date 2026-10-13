import { useMemo, useState } from 'react';
import type { SyncItem } from '../api';

/** Plain words for everyone; the raw sync codes stay in the tooltip. */
const ACTION_LABEL: Record<SyncItem['action'], string> = {
  push: 'Copy to iPhone',
  skip: 'Already on iPhone',
  delete: 'Remove from iPhone',
};

type SortKey = 'filename' | 'action' | 'size';

export default function SyncTable({
  rows,
  excluded,
  onToggleExclude,
  onToggleAll,
  disabled,
}: {
  rows: SyncItem[];
  excluded?: Set<string>;
  onToggleExclude?: (filename: string) => void;
  onToggleAll?: (exclude: boolean) => void;
  disabled?: boolean;
}) {
  const [selected, setSelected] = useState<string | null>(null);
  const [sortKey, setSortKey] = useState<SortKey>('filename');
  const [sortDir, setSortDir] = useState<1 | -1>(1);

  const sorted = useMemo(() => {
    const rank = { push: 0, delete: 1, skip: 2 };
    return [...rows].sort((a, b) => {
      let c = 0;
      if (sortKey === 'filename') c = a.filename.localeCompare(b.filename);
      else if (sortKey === 'size') c = a.size - b.size;
      else c = rank[a.action] - rank[b.action] || a.filename.localeCompare(b.filename);
      return c * sortDir;
    });
  }, [rows, sortKey, sortDir]);

  if (rows.length === 0) {
    return (
      <div className="ft-table">
        <div className="ft-empty">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
            <path d="M9 18V6l10-2v11" strokeLinecap="round" strokeLinejoin="round" />
            <circle cx="6.5" cy="18" r="2.5" />
            <circle cx="16.5" cy="15" r="2.5" />
          </svg>
          <strong>No changes to show</strong>
          <p>
            Choose the folder with your music or books above, then press Preview. freetunes compares it with
            your iPhone and lists here what it would copy.
          </p>
        </div>
      </div>
    );
  }

  function toggle(name: string) {
    setSelected((s) => (s === name ? null : name));
  }

  function flipSort(key: SortKey) {
    if (key === sortKey) setSortDir((d) => (d === 1 ? -1 : 1));
    else {
      setSortKey(key);
      setSortDir(1);
    }
  }

  const arrow = (key: SortKey) => (sortKey === key ? (sortDir === 1 ? ' ▲' : ' ▼') : '');
  const ariaSort = (key: SortKey) => (sortKey !== key ? 'none' : sortDir === 1 ? 'ascending' : 'descending');
  const actionable = rows.filter((r) => r.action !== 'skip');
  const excludedCount = actionable.filter((r) => excluded?.has(r.filename)).length;
  // Cap the DOM: huge libraries still preview fully, but only the first
  // 2000 rows render — the note below says so honestly.
  const RENDER_CAP = 2000;
  const visible = sorted.slice(0, RENDER_CAP);

  return (
    <>
      {actionable.length > 0 && onToggleAll && (
        <div className="ft-sync-selectbar">
          <span>
            {actionable.length - excludedCount} of {actionable.length} selected
          </span>
          <button className="ft-link-btn" disabled={disabled} onClick={() => onToggleAll(false)}>
            Select all
          </button>
          <button className="ft-link-btn" disabled={disabled} onClick={() => onToggleAll(true)}>
            Exclude all
          </button>
        </div>
      )}
      <div
        className="ft-table"
        role="table"
        aria-label="What sync will do"
        aria-rowcount={sorted.length + 1}
        aria-colcount={6}
      >
        <div className="ft-row head ft-row-sync" role="row">
          <div role="columnheader">
            <span className="ft-check-col" aria-hidden="true" />
          </div>
          <div role="columnheader" aria-sort={ariaSort('filename')}>
            <button className="ft-sort-btn" onClick={() => flipSort('filename')} title="Sort by file name">
              File{arrow('filename')}
            </button>
          </div>
          <div role="columnheader" aria-sort={ariaSort('action')}>
            <button className="ft-sort-btn" onClick={() => flipSort('action')} title="Sort by what happens">
              What happens{arrow('action')}
            </button>
          </div>
          <div role="columnheader">Why</div>
          <div role="columnheader" aria-sort={ariaSort('size')}>
            <button className="ft-sort-btn" onClick={() => flipSort('size')} title="Sort by size">
              Size{arrow('size')}
            </button>
          </div>
          <div role="columnheader">Status</div>
        </div>
        {visible.map((r, vi) => {
          const key = r.action + r.filename;
          const isSel = selected === key;
          const isExcluded = excluded?.has(r.filename) ?? false;
          const canExclude = r.action !== 'skip' && onToggleExclude;
          return (
            <div
              key={key}
              role="row"
              tabIndex={0}
              aria-selected={isSel}
              aria-rowindex={vi + 2}
              data-filename={r.filename}
              className={`ft-row ft-row-sync${isSel ? ' selected' : ''}${isExcluded ? ' excluded' : ''}`}
              onClick={() => toggle(key)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  toggle(key);
                } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                  e.preventDefault();
                  const rows = [...document.querySelectorAll('.ft-row-sync[data-filename]')];
                  const at = rows.indexOf(e.currentTarget as Element);
                  const next = rows[at + (e.key === 'ArrowDown' ? 1 : -1)] as HTMLElement | undefined;
                  next?.focus();
                }
              }}
            >
              <div>
                {canExclude ? (
                  <input
                    type="checkbox"
                    className="ft-check"
                    aria-label={
                      isExcluded ? `Include ${r.filename} in sync` : `Exclude ${r.filename} from sync`
                    }
                    checked={!isExcluded}
                    disabled={disabled}
                    onClick={(e) => e.stopPropagation()}
                    onChange={() => onToggleExclude!(r.filename)}
                  />
                ) : (
                  <span className="ft-check-col" aria-hidden="true" />
                )}
              </div>
              <div title={r.filename}>{r.filename}</div>
              <div>
                <span className={`pill ${r.action}`} title={`sync code: ${r.action}`}>
                  {isExcluded ? 'Excluded' : ACTION_LABEL[r.action]}
                </span>
              </div>
              <div>{r.reason}</div>
              <div>{r.size}</div>
              <div>{isExcluded ? 'skipped by you' : 'queued'}</div>
            </div>
          );
        })}
      </div>
      {sorted.length > visible.length && (
        <p className="ft-hint">
          Showing the first {visible.length} of {sorted.length} rows — use Search to narrow the list. The sync
          itself still covers every file.
        </p>
      )}
      <details className="ft-tech">
        <summary>Technical details: what do these words mean?</summary>
        <p>
          Copy to iPhone (code <code>push</code>) = new or changed file, identified by its SHA-256 hash.
          Already on iPhone (code <code>skip</code>) = identical hash on both sides, nothing to do. Remove
          from iPhone (code <code>delete</code>) = only with mirror mode, file missing on this computer.
          Reasons <code>new</code> / <code>changed</code> / <code>identical</code> come straight from the
          freetunes API. Uncheck a row to exclude it from the next sync run.
        </p>
      </details>
    </>
  );
}
