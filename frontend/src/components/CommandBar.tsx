import { motion, useMotionTemplate, useMotionValue, useSpring } from 'framer-motion';
import { Command, Search } from 'lucide-react';
import type { PointerEvent } from 'react';

export default function CommandBar({ onOpen }: { onOpen: () => void }) {
  const pointerX = useMotionValue(50);
  const pointerY = useMotionValue(50);
  const glowX = useSpring(pointerX, { stiffness: 260, damping: 28, mass: 0.45 });
  const glowY = useSpring(pointerY, { stiffness: 260, damping: 28, mass: 0.45 });
  const glow = useMotionTemplate`radial-gradient(150px circle at ${glowX}% ${glowY}%, rgba(255, 255, 255, 0.34), rgba(255, 255, 255, 0.08) 44%, transparent 72%)`;

  function trackPointer(event: PointerEvent<HTMLButtonElement>) {
    const bounds = event.currentTarget.getBoundingClientRect();
    pointerX.set(((event.clientX - bounds.left) / bounds.width) * 100);
    pointerY.set(((event.clientY - bounds.top) / bounds.height) * 100);
  }

  function resetPointer() {
    pointerX.set(50);
    pointerY.set(50);
  }

  return (
    <motion.button
      type="button"
      className="ft-command-bar"
      onClick={onOpen}
      onPointerMove={trackPointer}
      onPointerLeave={resetPointer}
      whileHover={{ y: -1 }}
      whileTap={{ scale: 0.98 }}
      transition={{ type: 'spring', stiffness: 420, damping: 28 }}
      aria-label="Open quick actions"
      aria-keyshortcuts="Control+K Meta+K"
    >
      <motion.span className="ft-command-bar-sheen" style={{ background: glow }} aria-hidden="true" />
      <span className="ft-command-bar-lead">
        <span className="ft-command-bar-icon">
          <Command size={14} strokeWidth={2} aria-hidden="true" />
        </span>
        <span>Quick actions</span>
      </span>
      <span className="ft-command-bar-hint">
        <Search size={14} strokeWidth={1.9} aria-hidden="true" />
        <span>Jump, preview, sync…</span>
      </span>
      <kbd>⌘K</kbd>
    </motion.button>
  );
}
