/**
 * Error envelope helpers. Every error the API emits has the shape:
 *   { error: { code, message, details } }
 * `details` is always present (null when there is nothing extra to say).
 */

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details: unknown;

  constructor(status: number, code: string, message: string, details: unknown = null) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export interface ErrorEnvelope {
  error: { code: string; message: string; details: unknown };
}

export function errorEnvelope(code: string, message: string, details: unknown = null): ErrorEnvelope {
  return { error: { code, message, details: details ?? null } };
}

/** 400 VALIDATION_ERROR. `details.message` always explains the problem. */
export function validationError(message: string, field?: string): ApiError {
  return new ApiError(400, 'VALIDATION_ERROR', message, field ? { field, message } : { message });
}

export function notFound(code: string, message: string): ApiError {
  return new ApiError(404, code, message, null);
}

export function unauthorized(message = '请先登录'): ApiError {
  return new ApiError(401, 'UNAUTHORIZED', message, null);
}

export function forbidden(code: string, message: string): ApiError {
  return new ApiError(403, code, message, null);
}

export function conflict(code: string, message: string, details: unknown = null): ApiError {
  return new ApiError(409, code, message, details);
}

export function payloadTooLarge(code: string, message: string, details: unknown = null): ApiError {
  return new ApiError(413, code, message, details);
}
