import { useEffect, useState } from 'react';
import { api, type Audiobook } from '../api';

function fmtDur(sec: number): string {
  if (!sec || sec <= 0) return '—';
  const s = Math.round(sec);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  return h > 0 ? `${h}h ${m}m` : m > 0 ? `${m}m ${r}s` : `${r}s`;
}

function fmtStamp(sec: number): string {
  const s = Math.max(0, Math.round(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  const mm = h > 0 ? String(m).padStart(2, '0') : String(m);
  return `${h > 0 ? `${h}:` : ''}${mm}:${String(r).padStart(2, '0')}`;
}

/** P3: OPDS catalog URL for ebook apps over Wi-Fi (Readest, etc). */
export function OpdsPanel({ booksDir }: { booksDir: string }) {
  const [copied, setCopied] = useState(false);
  if (!booksDir) return null;
  const url = api.libraryOpdsUrl(booksDir);
  return (
    <section className="ft-diag-card glass" aria-label="OPDS catalog">
      <header className="ft-diag-head">
        <div>
          <h3>Wi-Fi catalog (OPDS)</h3>
          <p>Ebook apps can pull from this computer — no cable. Paste the URL into Readest OPDS.</p>
        </div>
        <button
          className="ft-icon-btn"
          onClick={() => {
            try {
              void navigator.clipboard.writeText(window.location.origin + url);
              setCopied(true);
            } catch {
              /* noop */
            }
            setTimeout(() => setCopied(false), 2000);
          }}
        >
          {copied ? 'Copied ✓' : 'Copy OPDS URL'}
        </button>
      </header>
      <p className="ft-mono ft-hint" title={url}>
        {url}
      </p>
    </section>
  );
}

/** P4: audiobook durations + chapter lists for the current folder. */
export function AudiobookPanel({ dir }: { dir: string }) {
  const [books, setBooks] = useState<Audiobook[] | null>(null);
  const [error, setError] = useState('');
  const [open, setOpen] = useState<string | null>(null);

  useEffect(() => {
    if (!dir) {
      setBooks(null);
      return;
    }
    let cancelled = false;
    setBooks(null);
    setError('');
    api
      .libraryAudiobooks(dir)
      .then((list) => {
        if (!cancelled) setBooks(list);
      })
      .catch((e: unknown) => {
        if (!cancelled) setError(e instanceof Error ? e.message : String(e));
      });
    return () => {
      cancelled = true;
    };
  }, [dir]);

  if (!dir) return null;
  if (error)
    return (
      <p className="ft-hint" role="status">
        Audiobook details unavailable: {error}
      </p>
    );
  if (books === null)
    return (
      <p className="ft-hint" role="status">
        Reading audiobook durations…
      </p>
    );
  if (books.length === 0) return null;
  const total = books.reduce((n, b) => n + (b.duration_s || 0), 0);
  return (
    <section className="ft-diag-card glass" aria-label="Audiobook chapters">
      <header className="ft-diag-head">
        <div>
          <h3>Audiobooks · {books.length}</h3>
          <p role="status">
            {fmtDur(total)} total
            {books.some((b) => b.chapters.length > 0)
              ? ' · chapters listed below'
              : ' · no embedded chapters found'}
          </p>
        </div>
      </header>
      <div className="ft-table flush" role="table" aria-label="Audiobook durations and chapters">
        <div className="ft-row head" role="row">
          <div>Audiobook</div>
          <div>Length</div>
          <div>Chapters</div>
          <div />
        </div>
        {books.slice(0, 200).map((b) => (
          <div key={b.path} className="ft-row" role="row">
            <div className="ft-cell-main" title={b.path}>
              {b.title || b.filename}
            </div>
            <div className="ft-mono">{fmtDur(b.duration_s)}</div>
            <div>
              {b.chapters.length === 0 ? <span className="ft-hint">none</span> : `${b.chapters.length}`}
            </div>
            <div>
              {b.chapters.length > 0 && (
                <button
                  className="ft-link-btn"
                  aria-expanded={open === b.path}
                  onClick={() => setOpen((o) => (o === b.path ? null : b.path))}
                >
                  {open === b.path ? 'Hide' : 'Chapters…'}
                </button>
              )}
            </div>
          </div>
        ))}
      </div>
      {open &&
        (() => {
          const b = books.find((x) => x.path === open);
          if (!b) return null;
          return (
            <ol className="ft-history" aria-label={`Chapters in ${b.filename}`}>
              {b.chapters.map((c, i) => (
                <li key={`${c.start_s}-${i}`}>
                  <span className="ft-mono">{fmtStamp(c.start_s)}</span> {c.title || `Chapter ${i + 1}`}
                  {c.end_s != null && c.end_s > c.start_s && (
                    <span className="ft-hint"> → {fmtStamp(c.end_s)}</span>
                  )}
                </li>
              ))}
            </ol>
          );
        })()}
    </section>
  );
}
