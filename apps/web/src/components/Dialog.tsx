import { useEffect, useId, useRef, type ReactNode } from 'react';

/**
 * A dialog over the page (set builder, discount, PIN, payment …). Escape or "Cancel" closes it;
 * the first field gets the focus so the keyboard works straight away.
 */
export function Dialog({
  title,
  onClose,
  children,
  wide = false,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
  wide?: boolean;
}) {
  const id = useId();
  const box = useRef<HTMLDivElement>(null);
  // The newest onClose, without re-running the open-time effect below. Parents pass
  // `onClose={() => …}`, a new function on every render: when the effect depended on it, every
  // re-render of the page behind (data refresh, window size) moved the focus back to the first field
  // while the user was typing in another one (owner bug, 2026-12-09).
  const close = useRef(onClose);
  useEffect(() => {
    close.current = onClose;
  });
  // Once, when the dialog opens: focus the first field and listen for Escape.
  useEffect(() => {
    const first = box.current?.querySelector<HTMLElement>(
      'input:not([type=hidden]):not([disabled]), select, textarea, button:not(.dialog__close)',
    );
    first?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      // Only the window on top closes (e.g. "Add delivery company" over the delivery pop-up).
      const open = document.querySelectorAll('.dialog-backdrop');
      if (box.current?.parentElement !== open[open.length - 1]) return;
      close.current();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  return (
    <div className="dialog-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div
        ref={box}
        className={`dialog${wide ? ' dialog--wide' : ''}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby={id}
      >
        <div className="dialog__head">
          <h2 id={id} className="card__title" style={{ margin: 0 }}>
            {title}
          </h2>
          <button type="button" className="dialog__close" aria-label="Close" onClick={onClose}>
            ×
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}
