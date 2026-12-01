// Demo app entry — a shared error class, one factory, and the healthy
// rate-limit failure (RATE_429 is registered AND used).

export class AppError extends Error {
  readonly code: string;
  readonly httpStatus?: number;

  constructor(code: string, message?: string, httpStatus?: number) {
    super(message ?? code);
    this.name = "AppError";
    this.code = code;
    if (httpStatus !== undefined) this.httpStatus = httpStatus;
  }
}

export function createError(code: string, message: string): AppError {
  return new AppError(code, message);
}

export function rateLimit(retryAfterSec: number): AppError {
  return createError("RATE_429", `Too many requests — retry in ${retryAfterSec}s`);
}
