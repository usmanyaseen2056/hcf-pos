/** Codes for calculations that must be refused. The API turns them into `{ code, message }`. */
export type CalculationErrorCode =
  | 'INVALID_INPUT'
  | 'DISCOUNT_EXCEEDS_LINE'
  | 'BILL_DISCOUNT_EXCEEDS_LINES'
  | 'TAX_EXEMPT_NOT_SUPPORTED'
  | 'TOTAL_BELOW_ZERO'
  | 'NO_TAX_RATE_FOR_DATE'
  | 'NO_PIECES_TAKEN'
  | 'NOTHING_TO_RETURN'
  | 'RETURN_EXCEEDS_SOLD'
  | 'DELIVERY_ALREADY_REFUNDED'
  | 'NOTHING_TO_PAY'
  | 'STOCK_NEGATIVE'
  | 'STOCK_RESERVED'
  | 'PAYMENT_EXCEEDS_OWED'
  | 'RECEIPT_EXCEEDS_ORDER';

export class CalculationError extends Error {
  constructor(
    readonly code: CalculationErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'CalculationError';
  }
}

/** Throw INVALID_INPUT unless `condition` holds. */
export function check(condition: boolean, message: string): asserts condition {
  if (!condition) throw new CalculationError('INVALID_INPUT', message);
}

/** A whole number ≥ 0 (or ≥ 1 when `min` is 1). Quantities are counts, not money. */
export function checkQuantity(value: number, name: string, min = 0): void {
  check(Number.isInteger(value) && value >= min, `${name} must be a whole number ≥ ${min}.`);
}
