import type { ErrorCode } from './types.ts';

export type IntegrationError = Error & { code: ErrorCode };

// Every error thrown by this integration carries one of the five documented codes.
export function makeError(code: ErrorCode, message: string): IntegrationError {
  const error = new Error(message) as IntegrationError;
  error.code = code;
  return error;
}
