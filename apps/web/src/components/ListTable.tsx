import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';

/** Space under the card: the page's bottom padding. */
const PAGE_BOTTOM = 40;

/**
 * Every list screen uses this (CLAUDE.md): the page header, search, filters and buttons stay in
 * place; only the rows scroll, inside a box that fills the rest of the screen, with the column
 * headings stuck to its top. The row count is under the box. On paper the whole list is printed.
 */
export function ListTable({
  label,
  head,
  children,
  count,
  noun = 'item',
  plural,
  countText,
  footer,
  className = '',
}: {
  /** The table's accessible name ("Products"). */
  label: string;
  /** The heading row(s): <tr><th>…</th></tr>. */
  head: ReactNode;
  /** The body rows. */
  children: ReactNode;
  /** How many rows (things) the list has, for "48 items". */
  count?: number;
  noun?: string;
  plural?: string;
  /** Instead of "48 items", e.g. "Entries 51–100". */
  countText?: string;
  /** Next to the count: paging or "Load more" buttons. */
  footer?: ReactNode;
  className?: string;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [maxHeight, setMaxHeight] = useState<number | undefined>(undefined);

  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const fit = () => {
      // The box ends where the screen ends, less the count and notes under it in its card. Anything
      // further down the page (a form below the list) is reached by scrolling the page.
      const scroller = el.closest('.content') ?? document.documentElement;
      const rect = el.getBoundingClientRect();
      const top = rect.top + scroller.scrollTop;
      const card = el.closest('.card') ?? el.parentElement;
      const below = card ? Math.min(card.getBoundingClientRect().bottom - rect.bottom, 200) : 0;
      const available = window.innerHeight - top - Math.max(below, 0) - PAGE_BOTTOM;
      setMaxHeight(Math.max(240, Math.floor(available)));
    };
    fit();
    const observer = new ResizeObserver(fit);
    const main = el.closest('.main');
    if (main) observer.observe(main);
    window.addEventListener('resize', fit);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', fit);
    };
  }, []);

  const text =
    countText ??
    (count === undefined ? null : `${count} ${count === 1 ? noun : (plural ?? `${noun}s`)}`);
  return (
    <>
      <div className="list-box" ref={box} style={{ maxHeight }}>
        <table className={`table list-table ${className}`.trim()} aria-label={label}>
          <thead>{head}</thead>
          <tbody>{children}</tbody>
        </table>
      </div>
      {(text || footer) && (
        <div className="list-footer">
          {text && (
            <p className="muted small list-count" role="status">
              {text}
            </p>
          )}
          {footer}
        </div>
      )}
    </>
  );
}
