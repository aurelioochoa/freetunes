import { motion } from 'framer-motion';

export default function ProgressTicks({
  value,
  max,
  label,
  detail,
  status = 'running',
}: {
  value: number;
  max: number;
  label: string;
  detail?: string;
  status?: 'running' | 'done' | 'error' | 'cancelled';
}) {
  const total = Math.max(1, max);
  const current = Math.max(0, Math.min(total, value));
  const percent = Math.round((current / total) * 100);
  const count = 24;
  const active = Math.round((current / total) * count);

  return (
    <div
      className={`ft-progress-ticks status-${status}`}
      role="progressbar"
      aria-valuemin={0}
      aria-valuemax={total}
      aria-valuenow={current}
      aria-valuetext={`${percent}% — ${label}`}
      aria-label={label}
    >
      <div className="ft-progress-tick-row" aria-hidden="true">
        {Array.from({ length: count }, (_, index) => (
          <motion.span
            key={index}
            data-on={index < active || undefined}
            initial={false}
            animate={{ opacity: index < active ? 1 : 0.25, scaleY: index === active - 1 ? 1.25 : 1 }}
            transition={{ type: 'spring', stiffness: 500, damping: 30 }}
          />
        ))}
      </div>
      <div className="ft-progress-copy">
        <strong>{percent}%</strong>
        <span>{label}</span>
        {detail && <small>{detail}</small>}
      </div>
    </div>
  );
}
