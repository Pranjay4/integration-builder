import type { ErrorCode } from './types.ts';

export type CodedError = Error & { code: ErrorCode };

// Messages never include tokens, emails, or names.
export function makeError(code: ErrorCode, message: string): CodedError {
  const error = new Error(message) as CodedError;
  error.code = code;
  return error;
}

export function badResponse(message: string): CodedError {
  return makeError('BAD_RESPONSE', message);
}
