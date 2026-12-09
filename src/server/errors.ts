import type { AppAccess, AppAccessReason } from "../types.js";

/** Error de autenticación/autorización del usuario (401/403). */
export class AuthError extends Error {
  readonly status: 401 | 403;
  readonly reason: AppAccessReason;
  readonly access?: AppAccess;

  constructor(status: 401 | 403, reason: AppAccessReason, access?: AppAccess) {
    super(reason);
    this.name = "AuthError";
    this.status = status;
    this.reason = reason;
    this.access = access;
  }
}

/** Error de configuración o de comunicación con auth-v2. Fallar cerrado. */
export class AuthServiceError extends Error {
  readonly status?: number;

  constructor(message: string, options: { status?: number; cause?: unknown } = {}) {
    super(message, { cause: options.cause });
    this.name = "AuthServiceError";
    this.status = options.status;
  }
}
