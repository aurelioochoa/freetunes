import { useLayoutEffect, useRef, useState } from 'react';
import { animate, motion, useMotionValue } from 'framer-motion';
import { Check, ChevronRight } from 'lucide-react';

export default function SlideToConfirm({
  label,
  onConfirm,
  disabled = false,
  tone = 'accent',
}: {
  label: string;
  onConfirm: () => void | Promise<void>;
  disabled?: boolean;
  tone?: 'accent' | 'danger';
}) {
  const trackRef = useRef<HTMLDivElement>(null);
  const handleRef = useRef<HTMLButtonElement>(null);
  const x = useMotionValue(0);
  const [max, setMax] = useState(0);
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);

  useLayoutEffect(() => {
    const measure = () => {
      const track = trackRef.current;
      const handle = handleRef.current;
      if (track && handle) setMax(Math.max(0, track.clientWidth - handle.offsetWidth - 8));
    };
    measure();
    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', measure);
      return () => window.removeEventListener('resize', measure);
    }
    const observer = new ResizeObserver(measure);
    if (trackRef.current) observer.observe(trackRef.current);
    return () => observer.disconnect();
  }, []);

  function reset() {
    setConfirmed(false);
    setBusy(false);
    x.set(0);
  }

  function finish() {
    if (disabled || busy) return;
    setBusy(true);
    setConfirmed(true);
    animate(x, max, { type: 'spring', stiffness: 520, damping: 34 });
    window.setTimeout(() => {
      void Promise.resolve(onConfirm()).finally(() => {
        window.setTimeout(reset, 620);
      });
    }, 170);
  }

  function handleDragEnd(_: unknown, info: { offset: { x: number }; velocity: { x: number } }) {
    if (info.offset.x >= max - 10 || info.velocity.x > 700) finish();
    else animate(x, 0, { type: 'spring', stiffness: 520, damping: 34 });
  }

  return (
    <div
      ref={trackRef}
      className={`ft-slide-confirm tone-${tone}${confirmed ? ' is-confirmed' : ''}`}
      data-confirmed={confirmed}
    >
      <span className="ft-slide-label">{confirmed ? 'Confirmed' : label}</span>
      <motion.button
        ref={handleRef}
        type="button"
        className="ft-slide-handle"
        drag="x"
        dragConstraints={{ left: 0, right: max }}
        dragElastic={0.06}
        dragMomentum={false}
        whileDrag={{ scale: 1.05 }}
        whileTap={{ scale: 0.96 }}
        style={{ x }}
        onDragEnd={handleDragEnd}
        onClick={(event) => {
          if (event.detail === 0) finish();
        }}
        onKeyDown={(event) => {
          if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault();
            finish();
          }
        }}
        disabled={disabled || busy}
        aria-label={confirmed ? `${label} confirmed` : label}
      >
        {confirmed ? (
          <Check size={17} strokeWidth={2.5} aria-hidden="true" />
        ) : (
          <ChevronRight size={17} strokeWidth={2.5} aria-hidden="true" />
        )}
      </motion.button>
      <span className="ft-sr-only" aria-live="polite">
        {confirmed ? 'Confirmed' : ''}
      </span>
    </div>
  );
}
