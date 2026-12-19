import { useState } from 'react';
import type { Format } from '../../shared/types.js';
import { targetsFor } from '../../shared/formats.js';
import type { QueueItem } from '../state.js';

const selectClass =
  'rounded-md border border-slate-300 bg-white px-2 py-1 text-sm uppercase text-slate-900 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 disabled:cursor-not-allowed disabled:opacity-50 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-100';

export interface FormatSelectorProps {
  item: Pick<QueueItem, 'localId' | 'from' | 'to' | 'status'>;
  onChange: (to: Format) => void;
}

/** Per-item target format dropdown (Requirements 3.2, 3.7). */
export function FormatSelector({ item, onChange }: FormatSelectorProps) {
  const targets = item.from ? targetsFor(item.from) : [];
  const disabled =
    !item.from || item.status === 'error' || item.status === 'converting' || item.status === 'done';
  return (
    <select
      aria-label="Target format"
      className={selectClass}
      disabled={disabled}
      value={item.to ?? ''}
      onChange={(e) => onChange(e.target.value as Format)}
    >
      {item.to === undefined && <option value="" />}
      {targets.map((t) => (
        <option key={t} value={t}>
          {t.toUpperCase()}
        </option>
      ))}
    </select>
  );
}

export interface ApplyToAllProps {
  items: readonly Pick<QueueItem, 'from' | 'status'>[];
  onApplyAll: (to: Format) => void;
}

/** "Apply to all" control (Requirement 3.7). Offers targets valid for at least one editable item. */
export function ApplyToAll({ items, onApplyAll }: ApplyToAllProps) {
  const options: Format[] = [];
  for (const it of items) {
    if (!it.from || it.status === 'error') continue;
    for (const t of targetsFor(it.from)) if (!options.includes(t)) options.push(t);
  }
  const [selected, setSelected] = useState<Format | ''>('');
  const current = selected && options.includes(selected) ? selected : (options[0] ?? '');

  return (
    <div className="flex items-center gap-2">
      <label className="text-sm text-slate-600 dark:text-slate-300" htmlFor="apply-all-select">
        Apply to all
      </label>
      <select
        id="apply-all-select"
        className={selectClass}
        disabled={options.length === 0}
        value={current}
        onChange={(e) => setSelected(e.target.value as Format)}
      >
        {options.map((t) => (
          <option key={t} value={t}>
            {t.toUpperCase()}
          </option>
        ))}
      </select>
      <button
        type="button"
        disabled={!current}
        onClick={() => current && onApplyAll(current)}
        className="rounded-md bg-indigo-600 px-3 py-1 text-sm font-medium text-white hover:bg-indigo-500 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 disabled:cursor-not-allowed disabled:opacity-50"
      >
        Apply
      </button>
    </div>
  );
}
