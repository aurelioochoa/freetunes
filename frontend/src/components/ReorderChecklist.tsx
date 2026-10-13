import { useEffect, useState } from 'react';
import { Reorder, useDragControls } from 'framer-motion';
import { AlertCircle, Check, ChevronDown, ChevronUp, Circle, GripVertical } from 'lucide-react';

export interface ChecklistItem {
  id: string;
  label: string;
  detail?: string;
  state?: 'todo' | 'active' | 'done' | 'blocked';
}

function ChecklistRow({
  item,
  index,
  count,
  onMove,
}: {
  item: ChecklistItem;
  index: number;
  count: number;
  onMove: (from: number, to: number) => void;
}) {
  const controls = useDragControls();
  const state = item.state ?? 'todo';
  const StateIcon = state === 'done' ? Check : state === 'blocked' ? AlertCircle : Circle;

  return (
    <Reorder.Item
      value={item}
      dragListener={false}
      dragControls={controls}
      className={`ft-checklist-row state-${state}`}
      whileDrag={{ scale: 1.02, zIndex: 2 }}
      transition={{ type: 'spring', stiffness: 420, damping: 32 }}
    >
      <button
        type="button"
        className="ft-checklist-grip"
        onPointerDown={(event) => controls.start(event)}
        aria-label={`Drag ${item.label}`}
        title="Drag to reorder"
      >
        <GripVertical size={16} strokeWidth={1.8} aria-hidden="true" />
      </button>
      <span className="ft-checklist-state" aria-hidden="true">
        <StateIcon size={16} strokeWidth={state === 'done' ? 2.6 : 1.8} />
      </span>
      <span className="ft-checklist-copy">
        <strong>{item.label}</strong>
        {item.detail && <small>{item.detail}</small>}
      </span>
      <span className="ft-checklist-move">
        <button
          type="button"
          disabled={index === 0}
          onClick={() => onMove(index, index - 1)}
          aria-label={`Move ${item.label} up`}
        >
          <ChevronUp size={14} aria-hidden="true" />
        </button>
        <button
          type="button"
          disabled={index === count - 1}
          onClick={() => onMove(index, index + 1)}
          aria-label={`Move ${item.label} down`}
        >
          <ChevronDown size={14} aria-hidden="true" />
        </button>
      </span>
    </Reorder.Item>
  );
}

export default function ReorderChecklist({
  items,
  title,
  description,
  onReorder,
}: {
  items: ChecklistItem[];
  title?: string;
  description?: string;
  onReorder?: (items: ChecklistItem[]) => void;
}) {
  const [order, setOrder] = useState(items);

  useEffect(() => {
    setOrder((current) => {
      const unchanged =
        current.length === items.length &&
        current.every(
          (item, index) =>
            item.id === items[index]?.id &&
            item.label === items[index]?.label &&
            item.detail === items[index]?.detail &&
            item.state === items[index]?.state
        );
      return unchanged ? current : items;
    });
  }, [items]);

  function move(from: number, to: number) {
    if (to < 0 || to >= order.length) return;
    const next = [...order];
    const [item] = next.splice(from, 1);
    if (!item) return;
    next.splice(to, 0, item);
    setOrder(next);
    onReorder?.(next);
  }

  return (
    <div className="ft-reorder-checklist">
      {title && <strong className="ft-reorder-title">{title}</strong>}
      {description && <p className="ft-reorder-description">{description}</p>}
      <Reorder.Group
        axis="y"
        values={order}
        onReorder={(next) => {
          setOrder(next);
          onReorder?.(next);
        }}
        className="ft-reorder-list"
        aria-label={title ?? 'Checklist'}
      >
        {order.map((item, index) => (
          <ChecklistRow key={item.id} item={item} index={index} count={order.length} onMove={move} />
        ))}
      </Reorder.Group>
    </div>
  );
}
