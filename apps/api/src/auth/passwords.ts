import { hash, verify } from '@node-rs/argon2';
import { HttpStatus } from '@nestjs/common';
import { AppError } from '../common/app-error.js';

/** Argon2id (the @node-rs/argon2 default). Never log or store the plain password or PIN. */
export function hashSecret(secret: string): Promise<string> {
  return hash(secret);
}

/** False for a missing hash or any malformed input — never throws on bad input. */
export async function verifySecret(
  storedHash: string | null | undefined,
  secret: string,
): Promise<boolean> {
  if (!storedHash) return false;
  try {
    return await verify(storedHash, secret);
  } catch {
    return false;
  }
}

export const MIN_PASSWORD_LENGTH = 8;

/** At least 8 characters (owner decision, Phase 03). */
export function checkPasswordRules(password: string): void {
  if (password.length < MIN_PASSWORD_LENGTH) {
    throw new AppError(
      'PASSWORD_TOO_SHORT',
      `The password must have at least ${MIN_PASSWORD_LENGTH} characters.`,
      HttpStatus.BAD_REQUEST,
    );
  }
}

/** Approval PINs are 4–6 digits (owner decision, Phase 03). */
export function checkPinRules(pin: string): void {
  if (!/^\d{4,6}$/.test(pin)) {
    throw new AppError('PIN_INVALID', 'The PIN must be 4 to 6 digits.', HttpStatus.BAD_REQUEST);
  }
}
