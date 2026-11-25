import { HttpStatus, NotFoundException } from '@nestjs/common';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { toErrorBody } from './all-exceptions.filter.js';
import { AppError } from './app-error.js';
import { ZodValidationPipe, zodDto } from './zod-validation.pipe.js';

describe('error format { code, message }', () => {
  it('keeps the code of a business error', () => {
    const result = toErrorBody(new AppError('DISCOUNT_TOO_LARGE', 'Too big.', 422));
    expect(result).toEqual({
      status: 422,
      body: { code: 'DISCOUNT_TOO_LARGE', message: 'Too big.' },
    });
  });

  it('maps Nest HTTP errors to a code', () => {
    const result = toErrorBody(new NotFoundException('No such invoice'));
    expect(result).toEqual({
      status: 404,
      body: { code: 'NOT_FOUND', message: 'No such invoice' },
    });
  });

  it('hides details of unexpected errors', () => {
    const result = toErrorBody(new Error('password=secret'));
    expect(result.status).toBe(HttpStatus.INTERNAL_SERVER_ERROR);
    expect(result.body.code).toBe('INTERNAL_ERROR');
    expect(result.body.message).not.toContain('secret');
  });
});

describe('ZodValidationPipe', () => {
  class NameDto extends zodDto(z.object({ name: z.string().min(1) })) {}
  const pipe = new ZodValidationPipe();

  it('passes valid input through (parsed)', () => {
    expect(pipe.transform({ name: 'Sarah' }, { type: 'body', metatype: NameDto })).toEqual({
      name: 'Sarah',
    });
  });

  it('rejects invalid input with VALIDATION_FAILED and field details', () => {
    try {
      pipe.transform({ name: '' }, { type: 'body', metatype: NameDto });
      expect.unreachable();
    } catch (error) {
      const { status, body } = toErrorBody(error);
      expect(status).toBe(400);
      expect(body.code).toBe('VALIDATION_FAILED');
      expect(body.details?.[0]?.path).toBe('name');
    }
  });

  it('leaves values without a schema alone', () => {
    expect(pipe.transform('42', { type: 'param', metatype: String })).toBe('42');
  });
});
