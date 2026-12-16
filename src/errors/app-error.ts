import { PUBLIC_ERROR_CODES, isErrorCode, type ErrorCode } from '@/errors/errors-shared';

// The one error class (rule 19 allows classes for error subtypes). param
// names the request parameter at fault, as a dotted path
// ("signer.address.postal_code"), never its value.
export class AppError extends Error {
  readonly code: ErrorCode;
  readonly status: number;
  readonly param: string | null;

  constructor(code: ErrorCode, options?: { cause?: unknown; param?: string }) {
    super(code, options?.cause === undefined ? undefined : { cause: options.cause });
    this.name = 'AppError';
    this.code = code;
    this.status = PUBLIC_ERROR_CODES[code].status;
    this.param = options?.param ?? null;
  }
}

// Rule 22: every throw goes through this.
export function createAppError(code: ErrorCode, cause?: unknown): AppError {
  return cause === undefined ? new AppError(code) : new AppError(code, { cause });
}

// An error about one request parameter.
export function createParamError(code: ErrorCode, param: string): AppError {
  return new AppError(code, { param });
}

// Database functions raise P0001 with the code as message; drivers wrap
// that error, so the cause chain is searched (a few levels at most).
export function toAppError(error: unknown): AppError {
  if (error instanceof AppError) return error;
  let current: unknown = error;
  for (let depth = 0; depth < 4 && current !== undefined; depth += 1) {
    const message = readErrorMessage(current);
    if (message !== undefined && isErrorCode(message)) return createAppError(message, error);
    current = typeof current === 'object' && current !== null && 'cause' in current ? current.cause : undefined;
  }
  return createAppError('ERR_INTERNAL', error);
}

function readErrorMessage(error: unknown): string | undefined {
  if (typeof error !== 'object' || error === null) return undefined;
  if (!('message' in error)) return undefined;
  const { message } = error;
  return typeof message === 'string' ? message : undefined;
}
