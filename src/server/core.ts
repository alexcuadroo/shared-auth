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
 * Implementación del SDK de servidor, sin `server-only`.
 *
 * No se publica como entrypoint: `./index.ts` la expone con la barrera
 * `server-only` y `./node.ts` expone solo lo que necesita un proceso Node.
 */

function isBanActive(user: SessionUser, now = Date.now()): boolean {
  if (!user.banned) return false;
  if (!user.banExpires) return true;
  const expires = Date.parse(user.banExpires);
  // Fecha ilegible: fallar cerrado y considerar el ban vigente.
  return Number.isFinite(expires) ? expires > now : true;
}

function reasonOr(
  reason: AppAccessReason | null,
  fallback: AppAccessReason,
): AppAccessReason {
  return reason ?? fallback;
}

/**
 * Un permiso en blanco es casi siempre una constante mal definida. Omitirlo
 * autorizaría por la sola membresía, así que se rechaza.
 */
function assertPermission(permission: string | null | undefined): void {
  if (permission != null && !permission.trim()) {
    throw new AuthServiceError("El permiso no puede estar vacío.");
  }
}

function isSession(data: Session): boolean {
  return (
    typeof data === "object" &&
    typeof data.session === "object" &&
    data.session !== null &&
    typeof data.user?.id === "string" &&
    data.user.id !== ""
  );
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

  if (data === null) return { session: null, setCookies };
  if (!isSession(data)) {
    throw new AuthServiceError("Respuesta de sesión inválida.", { status });
  }

  return { session: data, setCookies };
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
  assertPermission(options.permission);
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
  assertPermission(options.permission);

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

  const { data, status } = await fetchAuthJson<UserAppsResponse | null>(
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

  if (!Array.isArray(data?.apps)) {
    throw new AuthServiceError("Respuesta de apps inválida.", { status });
  }

  return data.apps;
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
  // Acá el permiso es obligatorio: `undefined` o `null` tampoco se aceptan.
  assertPermission(permission ?? "");

  const { access } = await getAppAccessWithHeaders({ ...options, permission });
  if (!access.authenticated) {
    throw new AuthError(401, reasonOr(access.reason, "no_session"), access);
  }
  if (!access.allowed) {
    throw new AuthError(403, reasonOr(access.reason, "permission_denied"), access);
  }
  return access;
}
