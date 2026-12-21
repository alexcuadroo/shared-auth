import "server-only";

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
export * from "./core.js";
