import { HttpException, HttpStatus } from '@nestjs/common';

/** Every error the API returns has this shape. */
export interface ErrorBody {
  code: string;
  message: string;
  /** Optional field-level problems (validation). */
  details?: { path: string; message: string }[];
}

/**
 * Throw this for business errors, e.g.
 * `throw new AppError('DISCOUNT_TOO_LARGE', 'The discount is bigger than the line.', 422)`.
 */
export class AppError extends HttpException {
  constructor(
    readonly code: string,
    message: string,
    status: HttpStatus = HttpStatus.BAD_REQUEST,
    readonly details?: ErrorBody['details'],
  ) {
    super({ code, message, details }, status);
  }
}
