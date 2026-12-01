import type { PlaceholderInfo } from '../services/placeholderCheck';
import './PlaceholderChips.css';

/** Insert `token` over the selection [selStart, selEnd); returns the new value and the cursor after the token. */
export function insertAt(value: string, selStart: number, selEnd: number, token: string): { value: string; cursor: number } {
  const start = Math.max(0, Math.min(selStart, value.length));
  const end = Math.max(start, Math.min(selEnd, value.length));
  return { value: value.slice(0, start) + token + value.slice(end), cursor: start + token.length };
}

/** Clickable chips that insert a placeholder into their prompt box. */
export function InsertChips({ tokens, onInsert }: { tokens: string[]; onInsert: (token: string) => void }) {
  if (tokens.length === 0) return null;
  return (
    <div className="ph-row">
      <span className="ph-row-label">Insert:</span>
      {tokens.map(t => (
        <button
          key={t}
          type="button"
          className="ph-chip is-insert"
          title={`Insert ${t} at the cursor`}
          // Keep focus (and the cursor) in the textarea while clicking the chip.
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => onInsert(t)}
        >
          {t}
        </button>
      ))}
    </div>
  );
}

const STATUS_CLASS: Record<PlaceholderInfo['status'], string> = {
  ok: 'is-ok',
  unknown: 'is-unknown',
  wrong_field: 'is-wrong-field',
};

/** Every placeholder found in a prompt box: ✓ known, red = not set up (click to fix), orange = wrong box. */
export function UsedPlaceholders({ items, onFixUnknown }: { items: PlaceholderInfo[]; onFixUnknown: (name: string) => void }) {
  if (items.length === 0) return null;
  return (
    <div className="ph-row">
      <span className="ph-row-label">Placeholders used:</span>
      {items.map(item => item.status === 'unknown' ? (
        <button
          key={item.token}
          type="button"
          className={`ph-chip ${STATUS_CLASS[item.status]}`}
          title={item.hover}
          onClick={() => onFixUnknown(item.name)}
        >
          {item.token} ✗
        </button>
      ) : (
        <span key={item.token} className={`ph-chip ${STATUS_CLASS[item.status]}`} title={item.hover}>
          {item.token} {item.status === 'ok' ? '✓' : '!'}
        </span>
      ))}
    </div>
  );
}
