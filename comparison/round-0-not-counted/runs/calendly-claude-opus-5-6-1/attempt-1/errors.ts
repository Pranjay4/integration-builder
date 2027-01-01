import type { ErrorCode } from './types.ts';

/** Messages must never contain tokens, emails, names or response bodies. */
export class IntegrationError extends Error {
  code: ErrorCode;

  constructor(code: ErrorCode, message: string) {
    super(message);
    this.name = 'IntegrationError';
    this.code = code;
  }
}
