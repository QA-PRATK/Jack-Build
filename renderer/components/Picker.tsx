import { KeyboardEvent, ReactNode, useEffect, useRef, useState } from 'react';
import { useDebounce } from '../hooks/useDebounce';

/** Type-ahead search box. Arrow keys move, Enter picks, Esc closes. Used for suppliers, customers and products. */
export function Picker<T extends { _id: string }>({ initial = '', placeholder, fetcher, label, renderItem, onPick, onClear, autoFocus, disabled, className = '', ariaLabel }: {
  initial?: string; placeholder?: string; fetcher: (q: string) => Promise<T[]>; label: (item: T) => string;
  renderItem: (item: T) => ReactNode; onPick: (item: T) => void; onClear?: () => void;
  autoFocus?: boolean; disabled?: boolean; className?: string; ariaLabel?: string;
}) {
  const [text, setText] = useState(initial);
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<T[]>([]);
  const [active, setActive] = useState(0);
  const [loading, setLoading] = useState(false);
  const pickedLabel = useRef(initial);
  const box = useRef<HTMLDivElement>(null);
  const dq = useDebounce(text, 200);

  useEffect(() => {
    if (!open) return;
    let live = true;
    setLoading(true);
    fetcher(dq).then((r) => { if (live) { setItems(r); setActive(0); } }).catch(() => live && setItems([])).finally(() => live && setLoading(false));
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dq, open]);

  useEffect(() => {
    const close = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, []);

  const pick = (item: T) => {
    const l = label(item);
    pickedLabel.current = l; setText(l); setOpen(false); onPick(item);
  };

  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); setOpen(true); setActive((a) => Math.min(a + 1, items.length - 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActive((a) => Math.max(a - 1, 0)); }
    else if (e.key === 'Enter' && open && items[active]) { e.preventDefault(); pick(items[active]); }
    else if (e.key === 'Escape' && open) { e.stopPropagation(); setOpen(false); }
  };

  return (
    <div ref={box} className={`relative ${className}`}>
      <input className="input" value={text} placeholder={placeholder} autoFocus={autoFocus} disabled={disabled} aria-label={ariaLabel}
        role="combobox" aria-expanded={open} autoComplete="off"
        onChange={(e) => { setText(e.target.value); setOpen(true); if (pickedLabel.current && e.target.value !== pickedLabel.current) { pickedLabel.current = ''; onClear?.(); } }}
        onFocus={() => setOpen(true)} onKeyDown={onKey} />
      {open && (
        <ul role="listbox" className="absolute z-30 mt-1 max-h-64 min-w-full overflow-auto rounded-md border border-slate-200 bg-white py-1 shadow-lg dark:border-ink-600 dark:bg-ink-800">
          {loading && items.length === 0 && <li className="px-3 py-2 text-sm text-slate-500">Searching…</li>}
          {!loading && items.length === 0 && <li className="px-3 py-2 text-sm text-slate-500">No matches</li>}
          {items.map((it, i) => (
            <li key={it._id} role="option" aria-selected={i === active} onMouseDown={(e) => { e.preventDefault(); pick(it); }} onMouseEnter={() => setActive(i)}
              className={`cursor-pointer px-3 py-2 text-sm ${i === active ? 'bg-brand-50 dark:bg-ink-700' : ''}`}>
              {renderItem(it)}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
