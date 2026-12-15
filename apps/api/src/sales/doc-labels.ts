/** E-18 for estimates (client 2026-12-11 on), Q-41 for the older quotations. */
export const quoteLabel = (q: { kind: string; number: number }) =>
  `${q.kind === 'ESTIMATE' ? 'E-' : 'Q-'}${q.number}`;

/** "Estimate" or "Quotation" (older rows). */
export const quoteName = (q: { kind: string }) =>
  q.kind === 'ESTIMATE' ? 'Estimate' : 'Quotation';
