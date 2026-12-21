/**
 * Entrypoint para procesos Node fuera de Next (Express, Hono, bots, jobs).
 *
 * Misma API que `@alexndh/auth/server`, pero sin `server-only`: funciona sin
 * `node --conditions=react-server`. A cambio, no tiene la barrera de build
 * contra código de navegador: dentro de Next usá `@alexndh/auth/server/next`.
 */
export * from "./core.js";
