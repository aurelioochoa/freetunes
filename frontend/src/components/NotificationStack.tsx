import { AnimatePresence, motion } from 'framer-motion';
import { AlertTriangle, CheckCircle2, Info, X, XCircle, type LucideIcon } from 'lucide-react';

export type ToastKind = 'info' | 'ok' | 'warn' | 'error';

export interface ToastItem {
  id: number;
  text: string;
  kind: ToastKind;
}

const ICONS: Record<ToastKind, LucideIcon> = {
  info: Info,
  ok: CheckCircle2,
  warn: AlertTriangle,
  error: XCircle,
};

export default function NotificationStack({
  items,
  onDismiss,
}: {
  items: ToastItem[];
  onDismiss: (id: number) => void;
}) {
  return (
    <div className="ft-toasts" aria-label="Notifications" aria-live="polite">
      <AnimatePresence initial={false}>
        {items.map((item) => {
          const Icon = ICONS[item.kind];
          return (
            <motion.div
              key={item.id}
              layout
              className={`ft-toast is-${item.kind}`}
              role={item.kind === 'error' ? 'alert' : 'status'}
              initial={{ opacity: 0, x: 24, scale: 0.96 }}
              animate={{ opacity: 1, x: 0, scale: 1 }}
              exit={{ opacity: 0, x: 24, scale: 0.96 }}
              transition={{ type: 'spring', stiffness: 420, damping: 32 }}
            >
              <Icon size={16} strokeWidth={2} aria-hidden="true" />
              <span>{item.text}</span>
              <button type="button" onClick={() => onDismiss(item.id)} aria-label="Dismiss notification">
                <X size={14} strokeWidth={2} aria-hidden="true" />
              </button>
            </motion.div>
          );
        })}
      </AnimatePresence>
    </div>
  );
}
