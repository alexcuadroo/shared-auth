import "server-only";

import type {
  AppAccess,
  AppAccessReason,
  Session,
  SessionUser,
  UserApp,
  UserAppAccess,
  UserAppsResponse,
} from "../types.js";
import {
  fetchAuthJson,
  resolveBaseUrl,
  resolveRequestHeaders,
  resolveServiceToken,
  type AppAccessOptions,
  type ServerAuthOptions,
} from "./config.js";
import { AuthError, AuthServiceError } from "./errors.js";

export type { AppAccessOptions, ServerAuthOptions } from "./config.js";
export { AuthError, AuthServiceError } from "./errors.js";

/**
 * SDK de servidor de @alexndh/auth.
 *
 * - `getServerSession()`: sesión tipada del usuario actual.
 * - `getAppAccess()`: decisión de acceso a esta app (membresía, plan, roles,
 *   permisos).
 * - `requireAuth()`: exige sesión válida.
 * - `requirePermission()`: exige sesión + permiso.
 * - `getUserAppAccess(userId)`: acceso de un usuario por id, sin cookie. Solo
 *   servidor-a-servidor (bots, jobs); nunca exponerlo al navegador.
 *
 * El módulo importa `server-only`: Next falla el build si alguien lo importa
 * desde un Client Component. Las credenciales (`AUTH_SERVICE_TOKEN`) nunca
 * llegan al navegador.
 */

function isBanActive(user: SessionUser, now = Date.now()): boolean {
  if (!user.banned) return false;
  if (!user.banExpires) return true;
  const expires = Date.parse(user.banExpires);
  return Number.isFinite(expires) ? expires > now : false;
}

function reasonOr(
  reason: AppAccessReason | null,
  fallback: AppAccessReason,
): AppAccessReason {
  return reason ?? fallback;
}

/** Sesión + `Set-Cookie` de una posible renovación. */
export async function getServerSessionWithHeaders(
  options: ServerAuthOptions = {},
): Promise<{ session: Session | null; setCookies: string[] }> {
  const headers = resolveRequestHeaders(options);
  const cookie = headers.get("cookie");
  if (!cookie) return { session: null, setCookies: [] };

  const base = resolveBaseUrl(options);
  const { data, status, setCookies } = await fetchAuthJson<Session | null>(
    `${base}/api/auth/get-session`,
    {
      method: "GET",
      headers: {
        cookie,
        accept: "application/json",
      },
    },
    options,
  );

  if (status === 401) return { session: null, setCookies };
  if (status < 200 || status >= 300) {
    throw new AuthServiceError("El servicio de auth falló al leer la sesión.", {
      status,
    });
  }

  return { session: data ?? null, setCookies };
}

function resolveAppSlug(options: ServerAuthOptions): string {
  const appSlug = options.appSlug?.trim() || process.env.AUTH_APP_SLUG?.trim();
  if (!appSlug) {
    throw new AuthServiceError("Falta AUTH_APP_SLUG (o options.appSlug).");
  }
  return appSlug;
}

function assertAuthorizeResponse<T extends { authenticated: boolean; allowed: boolean }>(
  data: T | null,
  status: number,
): asserts data is T {
  if (status === 401) {
    throw new AuthServiceError("El token de servicio fue rechazado.", { status });
  }
  if (status === 403) {
    throw new AuthServiceError(
      "El token de servicio no pertenece a esta app.",
      { status },
    );
  }
  if (status < 200 || status >= 300) {
    throw new AuthServiceError("El servicio de auth falló al autorizar.", {
      status,
    });
  }
  if (!data || typeof data.authenticated !== "boolean" || typeof data.allowed !== "boolean") {
    throw new AuthServiceError("Respuesta de autorización inválida.", { status });
  }
}

/** Sesión tipada del usuario actual, o `null`. */
export async function getServerSession(
  options: ServerAuthOptions = {},
): Promise<Session | null> {
  return (await getServerSessionWithHeaders(options)).session;
}

/** Decisión de acceso + `Set-Cookie` de una posible renovación. */
export async function getAppAccessWithHeaders(
  options: AppAccessOptions = {},
): Promise<{ access: AppAccess; setCookies: string[] }> {
  const appSlug = resolveAppSlug(options);
  const serviceToken = resolveServiceToken(options);
  const headers = resolveRequestHeaders(options);
  const cookie = headers.get("cookie");
  const base = resolveBaseUrl(options);

  const { data, status, setCookies } = await fetchAuthJson<AppAccess | null>(
    `${base}/api/internal/authorize`,
    {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${serviceToken}`,
        ...(cookie ? { cookie } : {}),
      },
      body: JSON.stringify({
        app: appSlug,
        ...(options.permission ? { permission: options.permission } : {}),
      }),
    },
    options,
  );

  assertAuthorizeResponse(data, status);
  return { access: data, setCookies };
}

/** Decisión de acceso a esta app. No lanza por falta de sesión o permiso. */
export async function getAppAccess(
  options: AppAccessOptions = {},
): Promise<AppAccess> {
  return (await getAppAccessWithHeaders(options)).access;
}

/**
 * Decisión de acceso a esta app para un usuario concreto, identificado por id.
 *
 * Solo servidor-a-servidor: para procesos sin sesión de navegador (un bot, un
 * job). Se autentica con el token de servicio y NO envía cookie. Nunca la
 * expongas al navegador ni aceptes el `userId` de un cliente sin verificarlo:
 * quien la llama decide por quién pregunta.
 *
 * No lanza por falta de membresía o permiso: devuelve `allowed: false` con
 * `reason`. Lanza `AuthServiceError` si el token es rechazado (401), no
 * pertenece a la app (403), el auth falla o la respuesta es inválida.
 */
export async function getUserAppAccess(
  userId: string,
  options: AppAccessOptions = {},
): Promise<UserAppAccess> {
  if (typeof userId !== "string" || !userId.trim()) {
    throw new AuthServiceError("El userId es obligatorio.");
  }

  const appSlug = resolveAppSlug(options);
  const serviceToken = resolveServiceToken(options);
  const base = resolveBaseUrl(options);

  const { data, status } = await fetchAuthJson<UserAppAccess | null>(
    `${base}/api/internal/authorize-user`,
    {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${serviceToken}`,
      },
      body: JSON.stringify({
        app: appSlug,
        userId: userId.trim(),
        ...(options.permission ? { permission: options.permission } : {}),
      }),
    },
    options,
  );

  assertAuthorizeResponse(data, status);
  return data;
}

/**
 * Apps a las que el usuario actual tiene membresía activa.
 * Útil para un selector/listado de aplicaciones dentro de la app.
 */
export async function getUserApps(
  options: ServerAuthOptions = {},
): Promise<UserApp[]> {
  const serviceToken = resolveServiceToken(options);
  const headers = resolveRequestHeaders(options);
  const cookie = headers.get("cookie");
  const base = resolveBaseUrl(options);

  const { data, status } = await fetchAuthJson<UserAppsResponse>(
    `${base}/api/internal/apps`,
    {
      method: "GET",
      headers: {
        authorization: `Bearer ${serviceToken}`,
        ...(cookie ? { cookie } : {}),
      },
    },
    options,
  );

  if (status === 401) {
    throw new AuthServiceError("El token de servicio fue rechazado.", { status });
  }
  if (status === 403) {
    throw new AuthServiceError("El token de servicio no está autorizado.", { status });
  }
  if (status < 200 || status >= 300) {
    throw new AuthServiceError("El servicio de auth falló al listar las apps.", {
      status,
    });
  }

  return data?.apps ?? [];
}

/**
 * Exige una sesión válida. Lanza:
 *  - `AuthError(401, "no_session")` si no hay sesión.
 *  - `AuthError(403, "banned")` si la cuenta está baneada.
 */
export async function requireAuth(
  options: ServerAuthOptions = {},
): Promise<Session> {
  const { session } = await getServerSessionWithHeaders(options);
  if (!session) throw new AuthError(401, "no_session");
  if (isBanActive(session.user)) throw new AuthError(403, "banned");
  return session;
}

/**
 * Exige sesión + permiso de esta app. Lanza:
 *  - `AuthError(401, ...)` si no hay sesión.
 *  - `AuthError(403, ...)` si no hay membresía, está suspendida/revocada,
 *    venció o el permiso no está concedido.
 *
 * El error trae `reason` y `access` para que la app decida el mensaje/redirect.
 */
export async function requirePermission(
  permission: string,
  options: ServerAuthOptions = {},
): Promise<AppAccess> {
  if (!permission.trim()) {
    throw new AuthServiceError("El permiso es obligatorio.");
  }

  const { access } = await getAppAccessWithHeaders({ ...options, permission });
  if (!access.authenticated) {
    throw new AuthError(401, reasonOr(access.reason, "no_session"), access);
  }
  if (!access.allowed) {
    throw new AuthError(403, reasonOr(access.reason, "permission_denied"), access);
  }
  return access;
}
