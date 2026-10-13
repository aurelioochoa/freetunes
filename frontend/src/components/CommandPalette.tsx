import { useEffect, useMemo, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import { Command, CornerDownLeft, Search } from 'lucide-react';

export interface PaletteAction {
  id: string;
  label: string;
  hint?: string;
  run: () => void;
}

export default function CommandPalette({
  open,
  onClose,
  actions,
}: {
  open: boolean;
  onClose: () => void;
  actions: PaletteAction[];
}) {
  const [q, setQ] = useState('');
  const [idx, setIdx] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  const filtered = useMemo(() => {
    const needle = q.trim().toLowerCase();
    if (!needle) return actions;
    return actions.filter((a) => `${a.label} ${a.hint ?? ''}`.toLowerCase().includes(needle));
  }, [actions, q]);

  useEffect(() => {
    if (open) {
      setQ('');
      setIdx(0);
      window.setTimeout(() => inputRef.current?.focus(), 30);
    }
  }, [open]);

  useEffect(() => setIdx(0), [q]);

  if (!open) return null;

  function pick(i: number) {
    const a = filtered[i] ?? filtered[0];
    if (!a) return;
    onClose();
    a.run();
  }

  return (
    <motion.div
      className="ft-palette-backdrop"
      onClick={onClose}
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ duration: 0.16 }}
    >
      <motion.div
        className="ft-palette"
        role="dialog"
        aria-modal="true"
        aria-label="Quick actions"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') {
            e.preventDefault();
            setIdx((i) => Math.min(i + 1, filtered.length - 1));
          } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            setIdx((i) => Math.max(i - 1, 0));
          } else if (e.key === 'Enter') {
            e.preventDefault();
            pick(idx);
          } else if (e.key === 'Escape') {
            e.preventDefault();
            onClose();
          }
        }}
        initial={{ opacity: 0, y: -12, scale: 0.98 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        transition={{ type: 'spring', stiffness: 420, damping: 32 }}
      >
        <div className="ft-palette-search">
          <Search size={16} strokeWidth={2} aria-hidden="true" />
          <input
            ref={inputRef}
            type="search"
            aria-label="Search actions"
            placeholder="Type a view or action — Preview, Sync, Backup…"
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
          <kbd>esc</kbd>
        </div>
        <div className="ft-palette-heading">
          <span>
            <Command size={13} strokeWidth={2} aria-hidden="true" />
            Actions
          </span>
          <span>{filtered.length} available</span>
        </div>
        <ul role="listbox" aria-label="Matching actions">
          {filtered.map((a, i) => (
            <li key={a.id} role="option" aria-selected={i === idx} className={i === idx ? 'active' : ''}>
              <button onClick={() => pick(i)}>
                <span>{a.label}</span>
                {a.hint && <span className="ft-palette-hint">{a.hint}</span>}
                {i === idx && <CornerDownLeft size={13} strokeWidth={2} aria-hidden="true" />}
              </button>
            </li>
          ))}
          {filtered.length === 0 && <li className="ft-palette-empty">No matching actions</li>}
        </ul>
      </motion.div>
    </motion.div>
  );
}
