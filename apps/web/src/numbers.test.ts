import { describe, expect, it } from 'vitest';
import { amountText, installSelectOnFocus, moneyProblem, wholeNumber } from './numbers';

describe('number fields (owner testing: "08" must be 8)', () => {
  it('drops leading zeros from whole numbers', () => {
    expect(wholeNumber('08')).toBe('8');
    expect(wholeNumber('0')).toBe('0');
    expect(wholeNumber('1 2a')).toBe('12');
  });
  it('drops leading zeros from amounts but keeps 0.50', () => {
    expect(amountText('0249.50')).toBe('249.50');
    expect(amountText('0.50')).toBe('0.50');
    expect(amountText('$79')).toBe('79');
  });
});

describe('money fields (owner testing B6)', () => {
  it('refuses amounts that are not dollars and cents', () => {
    expect(moneyProblem('60.0060')).toMatch(/Not a valid amount/);
    expect(moneyProblem('1.2.3')).toMatch(/Not a valid amount/);
    expect(moneyProblem('12.345')).toMatch(/Not a valid amount/);
    expect(moneyProblem('60')).toBeNull();
    expect(moneyProblem('60.00')).toBeNull();
    expect(moneyProblem('')).toBeNull();
  });

  it('selects an amount field when it gets the focus, so typing replaces 60.00', async () => {
    let listener: ((e: Event) => void) | null = null;
    installSelectOnFocus({
      addEventListener: (_: string, l: (e: Event) => void) => (listener = l),
    });
    const field = {
      tagName: 'INPUT',
      inputMode: 'decimal',
      type: 'text',
      selected: false,
      select() {
        this.selected = true;
      },
      ownerDocument: { activeElement: null as unknown },
    };
    field.ownerDocument.activeElement = field;
    const pin = { ...field, inputMode: 'numeric', type: 'password', selected: false };
    pin.ownerDocument = { activeElement: pin };
    listener!({ target: field } as unknown as Event);
    listener!({ target: pin } as unknown as Event);
    await new Promise((r) => setTimeout(r, 5));
    expect(field.selected).toBe(true);
    expect(pin.selected).toBe(false);
  });
});
