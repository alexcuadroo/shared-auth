/**
 * Entrypoint para procesos Node sin navegador ni Next (bots, jobs).
 *
 * No importa `server-only`, así que funciona sin
 * `node --conditions=react-server`. A cambio, no tiene la barrera de build
 * contra Client Components: dentro de Next usá `@alexndh/auth/server/next`.
 */
export { getUserAppAccess } from "./core.js";
export { AuthError, AuthServiceError } from "./errors.js";
export type { AppAccessOptions, ServerAuthOptions } from "./config.js";
export type { UserAppAccess } from "../types.js";
