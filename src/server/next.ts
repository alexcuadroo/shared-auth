import "server-only";

import { headers as nextHeaders } from "next/headers";
import type { AppAccess, Session, UserApp } from "../types.js";
import {
  getAppAccess as coreGetAppAccess,
  getAppAccessWithHeaders as coreGetAppAccessWithHeaders,
  getServerSession as coreGetServerSession,
  getServerSessionWithHeaders as coreGetServerSessionWithHeaders,
  getUserApps as coreGetUserApps,
  requireAuth as coreRequireAuth,
  requirePermission as coreRequirePermission,
  type AppAccessOptions,
  type ServerAuthOptions,
} from "./index.js";

/**
 * Entrypoint para Next.js App Router.
 *
 * Toma automáticamente los headers de la request actual con `next/headers()` y
 * delega en el SDK core. Si la app pasa `headers` explícitos, se respetan.
 *
 *   import { requirePermission } from "@alexndh/auth/server/next";
 *   const access = await requirePermission("dashboard.read");
 */
export type { AppAccessOptions, ServerAuthOptions } from "./index.js";
export { AuthError, AuthServiceError } from "./index.js";
/**
 * Servidor-a-servidor, sin cookie: no necesita los headers de la request, así
 * que se reexporta tal cual. Nunca exponerla al navegador.
 */
export { getUserAppAccess } from "./index.js";

async function withHeaders<T extends ServerAuthOptions>(options: T): Promise<T> {
  if (options.headers) return options;

  const incoming = await nextHeaders();
  const out = new Headers();
  incoming.forEach((value, key) => out.append(key, value));
  return { ...options, headers: out } as T;
}

export async function getServerSessionWithHeaders(
  options: ServerAuthOptions = {},
): Promise<{ session: Session | null; setCookies: string[] }> {
  return coreGetServerSessionWithHeaders(await withHeaders(options));
}

export async function getServerSession(
  options: ServerAuthOptions = {},
): Promise<Session | null> {
  return coreGetServerSession(await withHeaders(options));
}

export async function getAppAccessWithHeaders(
  options: AppAccessOptions = {},
): Promise<{ access: AppAccess; setCookies: string[] }> {
  return coreGetAppAccessWithHeaders(await withHeaders(options));
}

export async function getAppAccess(
  options: AppAccessOptions = {},
): Promise<AppAccess> {
  return coreGetAppAccess(await withHeaders(options));
}

export async function getUserApps(
  options: ServerAuthOptions = {},
): Promise<UserApp[]> {
  return coreGetUserApps(await withHeaders(options));
}

export async function requireAuth(
  options: ServerAuthOptions = {},
): Promise<Session> {
  return coreRequireAuth(await withHeaders(options));
}

export async function requirePermission(
  permission: string,
  options: ServerAuthOptions = {},
): Promise<AppAccess> {
  return coreRequirePermission(permission, await withHeaders(options));
}
