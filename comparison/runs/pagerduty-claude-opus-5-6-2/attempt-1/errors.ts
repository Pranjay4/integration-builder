export type ErrorCode = 'AUTH' | 'PERMISSION' | 'RATE_LIMIT' | 'UPSTREAM' | 'BAD_RESPONSE';

export class IntegrationError extends Error {
  readonly code: ErrorCode;
  /** HTTP status that caused the error, or null when there was none. */
  readonly status: number | null;

  constructor(code: ErrorCode, message: string, status: number | null = null) {
    super(message);
    this.name = 'IntegrationError';
    this.code = code;
    this.status = status;
  }
}
