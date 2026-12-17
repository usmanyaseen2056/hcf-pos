import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { api } from '../api/client';

export interface AddressSuggestion {
  line1: string;
  city: string;
  province: string;
  postalCode: string;
}

interface Answer {
  enabled: boolean;
  suggestions: AddressSuggestion[];
  attribution?: string;
}

const MAX_ROWS = 5;
/** Shorter texts are not searched. */
const MIN_LENGTH = 4;
const TYPING_PAUSE_MS = 350;

/** The second line of a suggestion: "Calgary, AB T2G 1J8" (a missing part leaves no gap). */
export const suggestionPlace = (s: AddressSuggestion) =>
  [s.city, [s.province, s.postalCode].filter(Boolean).join(' ')].filter(Boolean).join(', ');

/** The highlighted row after ↑ or ↓; past the end it goes round. -1 = no row yet. */
export const nextRow = (current: number, step: 1 | -1, rows: number) =>
  current < 0 ? (step === 1 ? 0 : rows - 1) : (current + step + rows) % rows;

/**
 * The street address box with suggestions (only when the shop set it up and the internet works;
 * typing by hand always works). It searches only when someone types in the box, so a picked
 * address, or one loaded from the customer, never searches by itself. The server sends Canadian
 * addresses only, Calgary first, then the rest of Alberta. A row whose postal code the map does not
 * know for sure leaves it empty, and says so (owner 2026-12-16).
 */
export function AddressField({
  id,
  label,
  value,
  onType,
  onPick,
}: {
  id: string;
  label: string;
  value: string;
  onType: (line1: string) => void;
  onPick: (s: AddressSuggestion) => void;
}) {
  const [list, setList] = useState<AddressSuggestion[]>([]);
  const [attribution, setAttribution] = useState<string | null>(null);
  const [active, setActive] = useState(-1);
  const box = useRef<HTMLDivElement>(null);
  const dropdown = useRef<HTMLDivElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  /** Counts up on typing, picking and closing: an answer that comes back later is ignored. */
  const search = useRef(0);
  const picked = useRef<string | null>(null);
  const open = list.length > 0;

  const close = () => {
    search.current += 1;
    clearTimeout(timer.current);
    setList([]);
    setActive(-1);
  };

  const type = (text: string) => {
    onType(text);
    setActive(-1);
    clearTimeout(timer.current);
    const mine = ++search.current;
    if (text.trim().length < MIN_LENGTH || text.trim() === picked.current) return setList([]);
    timer.current = setTimeout(() => {
      api<Answer>(`/addresses/suggest?q=${encodeURIComponent(text)}`, { background: true })
        .then((r) => {
          if (mine !== search.current) return;
          setList(r.enabled ? r.suggestions.slice(0, MAX_ROWS) : []);
          setAttribution(r.attribution ?? null);
          setActive(-1);
        })
        .catch(() => {
          if (mine === search.current) setList([]);
        });
    }, TYPING_PAUSE_MS);
  };

  const pick = (s: AddressSuggestion) => {
    picked.current = s.line1;
    close();
    onPick(s);
  };

  // The form was closed: no search and no late answer any more.
  useEffect(
    () => () => {
      search.current += 1;
      clearTimeout(timer.current);
    },
    [],
  );

  // A box near the bottom of the screen: scroll just enough to show the whole list.
  useEffect(() => {
    if (open) dropdown.current?.scrollIntoView({ block: 'nearest' });
  }, [open]);

  // Clicking anywhere else closes the list.
  useEffect(() => {
    if (!open) return;
    const outside = (e: PointerEvent) => {
      if (box.current?.contains(e.target as Node)) return;
      setList([]);
      setActive(-1);
    };
    document.addEventListener('pointerdown', outside);
    return () => document.removeEventListener('pointerdown', outside);
  }, [open]);

  const onKeyDown = (e: KeyboardEvent) => {
    if (!open) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      setActive(nextRow(active, e.key === 'ArrowDown' ? 1 : -1, list.length));
    } else if (e.key === 'Enter' && list[active]) {
      e.preventDefault();
      pick(list[active]);
    } else if (e.key === 'Escape') {
      // Only the list closes, not the customer dialog behind it.
      e.preventDefault();
      e.stopPropagation();
      close();
    }
  };

  return (
    <div className="field form-grid__full">
      <label htmlFor={id}>{label}</label>
      <div className="suggest" ref={box}>
        <input
          id={id}
          className="input"
          role="combobox"
          aria-autocomplete="list"
          aria-expanded={open}
          aria-controls={`${id}-list`}
          aria-activedescendant={active >= 0 ? `${id}-row-${active}` : undefined}
          autoComplete="off"
          value={value}
          onChange={(e) => type(e.target.value)}
          onKeyDown={onKeyDown}
          onBlur={close}
        />
        {open && (
          <div ref={dropdown} className="suggest__list" data-testid="address-suggestions">
            <ul id={`${id}-list`} role="listbox" aria-label="Address suggestions">
              {list.map((s, k) => (
                <li
                  key={`${s.line1}|${s.city}|${s.province}|${s.postalCode}`}
                  id={`${id}-row-${k}`}
                  role="option"
                  aria-selected={k === active}
                  className="suggest__row"
                  // Keep the cursor in the box, so the click is not a "click outside".
                  onMouseDown={(e) => e.preventDefault()}
                  onMouseEnter={() => setActive(k)}
                  onClick={() => pick(s)}
                >
                  <span className="strong">{s.line1}</span>
                  <span className="suggest__place">
                    {suggestionPlace(s)}
                    {!s.postalCode && ' · postal code not known, please type it'}
                  </span>
                </li>
              ))}
            </ul>
            {attribution && (
              <div className="suggest__source" onMouseDown={(e) => e.preventDefault()}>
                Address suggestions {attribution}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
