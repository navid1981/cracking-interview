import Icon from './Icon';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import './ValueDropdown.css';

interface ValueDropdownProps {
  values: string[];
  /** The value shown on the trigger (the variable's current value); '' when there are no values. */
  current: string;
  maxValues: number;
  onSelect: (value: string) => void;
  /** Return an error message to keep the input open, or null when the edit was accepted. */
  onAdd: (text: string) => string | null;
  onRename: (index: number, text: string) => string | null;
  onRemove: (index: number) => void;
  /** Choose-only (built-in variables): hides rename, remove and "+ Add value". */
  readOnlyValues?: boolean;
  /** Render with the list already open (used by tests; the position is recomputed on mount). */
  startOpen?: boolean;
}

type Editing = { kind: 'add' } | { kind: 'rename'; index: number } | null;

// Only one value dropdown may be open at a time (also when opened from the keyboard).
let closeOpenDropdown: (() => void) | null = null;

interface PopoverStyle {
  top: number;
  left: number;
  width: number;
  maxHeight: number;
  openUp: boolean;
}

/**
 * Value dropdown for a variable: the trigger shows the current value; the open list shows every value
 * (current one ticked) with rename / remove per value and a "+ Add value" row at the end
 * (none of those three with `readOnlyValues`: choose only). Long lists scroll inside the popover.
 * The popover is position: fixed so the dialog's scrolling container never clips it.
 */
export default function ValueDropdown({
  values,
  current,
  maxValues,
  onSelect,
  onAdd,
  onRename,
  onRemove,
  readOnlyValues = false,
  startOpen = false,
}: ValueDropdownProps) {
  const [open, setOpen] = useState(startOpen);
  const [editing, setEditing] = useState<Editing>(null);
  const [text, setText] = useState('');
  const [error, setError] = useState('');
  const [style, setStyle] = useState<PopoverStyle | null>(() =>
    startOpen ? { top: 0, left: 0, width: 0, maxHeight: 280, openUp: false } : null,
  );
  const wrapRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<() => void>(() => {});
  // Latest edit state and callbacks for the outside-click handler (its effect only re-runs on `open`).
  const latest = useRef({ editing, text, onAdd, onRename });
  latest.current = { editing, text, onAdd, onRename };

  const close = () => {
    setOpen(false);
    setEditing(null);
    setError('');
  };
  closeRef.current = close;

  // Opening this dropdown closes whichever other one is open.
  useEffect(() => {
    if (!open) return;
    const mine = () => closeRef.current();
    if (closeOpenDropdown && closeOpenDropdown !== mine) closeOpenDropdown();
    closeOpenDropdown = mine;
    return () => {
      if (closeOpenDropdown === mine) closeOpenDropdown = null;
    };
  }, [open]);

  // Position the popover from the trigger, flipping upwards when there is more room above.
  useLayoutEffect(() => {
    if (!open || !triggerRef.current) return;
    const rect = triggerRef.current.getBoundingClientRect();
    const below = window.innerHeight - rect.bottom - 12;
    const above = rect.top - 12;
    const openUp = below < 180 && above > below;
    const maxHeight = Math.max(120, Math.min(280, openUp ? above : below));
    setStyle({
      top: openUp ? rect.top - 4 : rect.bottom + 4,
      left: rect.left,
      width: rect.width,
      maxHeight,
      openUp,
    });
  }, [open, values.length]);

  // Focus the current value (else the first row, else "+ Add value", else the trigger) of THIS dropdown's list.
  const focusList = () => {
    const pop = popoverRef.current;
    const target =
      pop?.querySelector<HTMLElement>('.vd-option.current .vd-option-main') ??
      pop?.querySelector<HTMLElement>('.vd-option-main, .vd-add') ??
      triggerRef.current;
    target?.focus();
  };

  // Move focus into the list when it opens.
  useEffect(() => {
    if (!open || !style || editing) return;
    focusList();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, style !== null]);

  // When an inline edit ends (committed, cancelled, or its input unmounted at 10 values) focus would fall to
  // <body> and break Up/Down: put it back into the list.
  const wasEditing = useRef(false);
  useEffect(() => {
    if (editing) {
      wasEditing.current = true;
    } else if (wasEditing.current) {
      wasEditing.current = false;
      if (open) focusList();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editing]);

  // Outside click, resize and scroll close the popover (a fixed popover would detach otherwise).
  useEffect(() => {
    if (!open) return;
    const onMouseDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (wrapRef.current?.contains(t)) return;
      if ((t as HTMLElement).closest?.('.vd-popover')) return;
      // Text typed in "+ Add value" / rename but not confirmed with Enter: keep it instead of dropping it
      // (clicking Save right after typing would otherwise lose the value and fail validation).
      const { editing: pending, text: typed, onAdd: add, onRename: rename } = latest.current;
      if (pending && typed.trim() !== '') {
        const message = pending.kind === 'add' ? add(typed) : rename(pending.index, typed);
        if (message) {
          // Invalid text (e.g. a {PLACEHOLDER}): keep the list open and say why instead of dropping it silently.
          setError(message);
          return;
        }
      }
      close();
    };
    const onViewportChange = (e: Event) => {
      if ((e.target as HTMLElement | null)?.closest?.('.vd-popover')) return; // scrolling the list itself
      close();
    };
    document.addEventListener('mousedown', onMouseDown);
    window.addEventListener('resize', onViewportChange);
    window.addEventListener('scroll', onViewportChange, true);
    return () => {
      document.removeEventListener('mousedown', onMouseDown);
      window.removeEventListener('resize', onViewportChange);
      window.removeEventListener('scroll', onViewportChange, true);
    };
  }, [open]);

  // Escape: cancel an inline edit first, then close the popover — and stop there, so the dialog
  // underneath doesn't also close. Capture phase on window runs before the dialog's own handler.
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopImmediatePropagation();
      if (editing) {
        setEditing(null);
        setError('');
      } else {
        close();
        triggerRef.current?.focus();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [open, editing]);

  const startAdd = () => {
    setEditing({ kind: 'add' });
    setText('');
    setError('');
  };

  const startRename = (index: number) => {
    setEditing({ kind: 'rename', index });
    setText(values[index]);
    setError('');
  };

  const commit = () => {
    if (!editing) return;
    const message = editing.kind === 'add' ? onAdd(text) : onRename(editing.index, text);
    if (message) {
      setError(message);
      return;
    }
    setError('');
    // Rapid entry: after adding, stay in add mode (focused, empty) while there is room for another value.
    if (editing.kind === 'add' && values.length + 1 < maxValues) {
      setText('');
      return;
    }
    setEditing(null);
  };

  // Up/Down/Home/End move between the values and "+ Add value" (typing in the inline input is untouched).
  const onPopoverKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return;
    if ((e.target as HTMLElement).tagName === 'INPUT') return;
    const items = Array.from(e.currentTarget.querySelectorAll<HTMLElement>('.vd-option-main, .vd-add'));
    if (items.length === 0) return;
    e.preventDefault();
    const row = (e.target as HTMLElement).closest('.vd-option, .vd-add');
    const here = items.findIndex((el) => el === row || row?.contains(el));
    let next: number;
    if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = items.length - 1;
    else if (e.key === 'ArrowDown') next = here < 0 ? 0 : Math.min(items.length - 1, here + 1);
    else next = here < 0 ? items.length - 1 : Math.max(0, here - 1);
    items[next].focus();
  };

  const editInput = (
    <input
      type="text"
      className="vd-input"
      autoFocus
      value={text}
      placeholder={editing?.kind === 'add' ? 'New value' : 'Value'}
      aria-label={editing?.kind === 'add' ? 'New value' : 'Rename value'}
      onChange={(e) => {
        setText(e.target.value);
        setError('');
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          commit();
        }
      }}
    />
  );

  return (
    <div className="vd-wrap" ref={wrapRef}>
      <button
        type="button"
        ref={triggerRef}
        className={`vd-trigger ${open ? 'open' : ''}`}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => (open ? close() : setOpen(true))}
      >
        <span className={`vd-trigger-text ${current ? '' : 'empty'}`}>{current || 'Add value'}</span>
        <span className="vd-arrow" aria-hidden="true">▼</span>
      </button>

      {open && style && (
        <div
          ref={popoverRef}
          className="vd-popover"
          role="menu"
          onKeyDown={onPopoverKeyDown}
          style={{
            top: style.openUp ? undefined : style.top,
            bottom: style.openUp ? window.innerHeight - style.top : undefined,
            left: style.left,
            width: style.width,
            maxHeight: style.maxHeight,
          }}
        >
          {values.map((v, i) =>
            editing?.kind === 'rename' && editing.index === i ? (
              <div className="vd-option editing" key={i}>{editInput}</div>
            ) : (
              <div className={`vd-option ${v === current ? 'current' : ''}`} key={i}>
                <button
                  type="button"
                  role="menuitemradio"
                  aria-checked={v === current}
                  className="vd-option-main"
                  onClick={() => {
                    onSelect(v);
                    close();
                    triggerRef.current?.focus();
                  }}
                >
                  <span className="vd-check" aria-hidden="true">{v === current ? <Icon name="check" size={12} /> : ''}</span>
                  <span className="vd-option-text">{v}</span>
                </button>
                {!readOnlyValues && (
                  <>
                    <button type="button" className="vd-icon" title="Rename value" aria-label={`Rename ${v}`} onClick={() => startRename(i)}>
                      <Icon name="edit" size={14} />
                    </button>
                    <button type="button" className="vd-icon vd-remove" title="Remove value" aria-label={`Remove ${v}`} onClick={() => {
                        // An open inline edit holds a value INDEX; removing a row would shift it onto another value.
                        setEditing(null);
                        setError('');
                        onRemove(i);
                      }}>
                      <Icon name="close" />
                    </button>
                  </>
                )}
              </div>
            ),
          )}

          {!readOnlyValues &&
            values.length < maxValues &&
            (editing?.kind === 'add' ? (
              <div className="vd-option editing">{editInput}</div>
            ) : (
              <button type="button" role="menuitem" className="vd-add" onClick={startAdd}>
                + Add value
              </button>
            ))}

          {error && <div className="vd-error">{error}</div>}
        </div>
      )}
    </div>
  );
}
