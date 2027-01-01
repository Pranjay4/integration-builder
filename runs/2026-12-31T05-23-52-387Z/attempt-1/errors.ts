export type ErrorCode = 'AUTH' | 'PERMISSION' | 'RATE_LIMIT' | 'UPSTREAM' | 'BAD_RESPONSE';

export class IntegrationError extends Error {
  readonly code: ErrorCode;

  constructor(code: ErrorCode, message: string) {
    super(message);
    this.name = 'IntegrationError';
    this.code = code;
  }
}
