/**
 * Add set (owner 2026-12-28): a new set's rule for pieces left out starts on "Charge each piece's
 * own price"; "Keep the set discount" is still one click away, and an existing set keeps its rule.
 */
import { describe, expect, it } from 'vitest';
import { blankForm } from './SetFormPage';

describe('Add set form defaults', () => {
  it('a new set charges each piece its own price when pieces are left out', () => {
    expect(blankForm().pieceRemovalRule).toBe('INDIVIDUAL_PRICES');
  });
});
