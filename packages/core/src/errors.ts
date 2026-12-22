export const ERROR_CODES = [
  'ALLERGEN_BLOCKED',
  'DIET_BLOCKED',
  'RESTAURANT_CLOSED',
  'DIFFERENT_RESTAURANT',
  'OVER_BUDGET',
  'EMPTY_CART',
  'CONFIRMATION_INVALID',
  'CONFIRMATION_EXPIRED',
  'CART_CHANGED',
  'HIGH_VALUE_ACK_REQUIRED',
  'NOT_FOUND',
  'CANNOT_CANCEL',
  'INVALID_INPUT',
  'UNAUTHORIZED',
  'RATE_LIMITED',
  'INTERNAL_ERROR',
] as const;

export type ErrorCode = (typeof ERROR_CODES)[number];

export interface ErrorPayload {
  code: ErrorCode;
  message: string;
  hint: string;
}

export class AppError extends Error {
  readonly code: ErrorCode;
  readonly hint: string;
  readonly statusCode: number;

  constructor(
    code: ErrorCode,
    message: string,
    hint: string,
    statusCode: number,
  ) {
    super(message);
    this.name = 'AppError';
    this.code = code;
    this.hint = hint;
    this.statusCode = statusCode;
  }

  toJSON(): { error: ErrorPayload } {
    return {
      error: {
        code: this.code,
        message: this.message,
        hint: this.hint,
      },
    };
  }
}

export function isAppError(err: unknown): err is AppError {
  return err instanceof AppError;
}
