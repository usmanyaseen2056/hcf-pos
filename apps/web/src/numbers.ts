/**
 * Numbers as people type them, without leading zeros ("08" → "8", "0249.50" → "249.50"; "0.50"
 * stays). Used by every quantity and money field. PINs are NOT numbers: "0123" keeps its zero.
 */
export const wholeNumber = (v: string) => v.replace(/\D/g, '').replace(/^0+(?=\d)/, '');
export const amountText = (v: string) => v.replace(/[^\d.]/g, '').replace(/^0+(?=\d)/, '');

const MONEY = /^\d{1,8}(\.\d{1,2})?$/;

/**
 * The field error for a typed amount, or null when it is fine or still empty. "60.0060", "1.2.3"
 * and "12.345" are refused (owner testing B6), so a wrong number is never saved.
 */
export function moneyProblem(v: string): string | null {
  const t = v.trim();
  if (!t || MONEY.test(t)) return null;
  return 'Not a valid amount: use dollars and cents, like 60 or 60.00.';
}

/** Is this an amount or quantity field (the ones people type numbers into)? */
const isNumberField = (el: EventTarget | null): el is HTMLInputElement =>
  !!el &&
  (el as HTMLElement).tagName === 'INPUT' &&
  ['decimal', 'numeric'].includes((el as HTMLInputElement).inputMode) &&
  (el as HTMLInputElement).type !== 'password';

/**
 * Clicking or tabbing into an amount or quantity field selects what is in it, so typing replaces
 * it (a driver's default pay 60.00 then typing 60 gives 60, not "60.0060"). One listener for the
 * whole app; PIN fields are left alone.
 */
export function installSelectOnFocus(doc: Pick<Document, 'addEventListener'>) {
  doc.addEventListener('focusin', (e: Event) => {
    const el = e.target;
    if (!isNumberField(el)) return;
    // After the click has placed the caret, select everything.
    setTimeout(() => {
      if (el.ownerDocument.activeElement === el) el.select();
    }, 0);
  });
}
