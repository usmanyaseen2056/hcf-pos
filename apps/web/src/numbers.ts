/**
 * Numbers as people type them, without leading zeros ("08" → "8", "0249.50" → "249.50"; "0.50"
 * stays). Used by every quantity and money field. PINs are NOT numbers: "0123" keeps its zero.
 */
export const wholeNumber = (v: string) => v.replace(/\D/g, '').replace(/^0+(?=\d)/, '');
export const amountText = (v: string) => v.replace(/[^\d.]/g, '').replace(/^0+(?=\d)/, '');
