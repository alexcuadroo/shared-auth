import { AuthServiceError } from "./errors.js";

/**
 * Opciones comunes del SDK de servidor. Todos los valores se pueden pasar
 * explícitamente (útil para tests o para apps que no son Next); si faltan, se
 * leen las variables de entorno.
 */
export type ServerAuthOptions = {
  /** Slug de ESTA app en auth-v2. Default: `AUTH_APP_SLUG`. */
  appSlug?: string;
  /**
   * Headers de la petición actual. En Next App Router se pueden omitir: el SDK
   * usa `next/headers()`. En otros frameworks hay que pasarlos.
   */
  headers?: HeadersInit | Request;
  /** URL pública del auth. Default: `AUTH_URL` o `NEXT_PUBLIC_AUTH_URL`. */
  authUrl?: string;
  /** URL interna del auth. Default: `AUTH_INTERNAL_URL`. Tiene prioridad. */
  internalUrl?: string;
  /** Token de servicio de esta app. Default: `AUTH_SERVICE_TOKEN`. */
  serviceToken?: string;
  /** Timeout en ms. Default: `AUTH_TIMEOUT_MS` o 3000. */
  timeoutMs?: number;
  /** Inyección de fetch para tests. */
  fetch?: typeof fetch;
};

export type AppAccessOptions = ServerAuthOptions & {
  /** Permiso a comprobar. Si se omite, solo se resuelve el acceso a la app. */
  permission?: string | null;
};

const DEFAULT_TIMEOUT_MS = 3_000;

export function resolveBaseUrl(options: ServerAuthOptions): string {
  const raw =
    options.internalUrl?.trim() ||
    process.env.AUTH_INTERNAL_URL?.trim() ||
    options.authUrl?.trim() ||
    process.env.AUTH_URL?.trim() ||
    process.env.NEXT_PUBLIC_AUTH_URL?.trim();

  if (!raw) {
    throw new AuthServiceError(
      "Falta AUTH_INTERNAL_URL, AUTH_URL o NEXT_PUBLIC_AUTH_URL.",
    );
  }

  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new AuthServiceError(`La URL del servicio de auth no es válida: ${raw}`);
  }

  return url.toString().replace(/\/+$/, "");
}

export function resolveServiceToken(options: ServerAuthOptions): string {
  const token = options.serviceToken?.trim() || process.env.AUTH_SERVICE_TOKEN?.trim();
  if (!token) {
    throw new AuthServiceError(
      "Falta AUTH_SERVICE_TOKEN. El SDK de servidor no puede autorizar sin el token de la app.",
    );
  }
  return token;
}

export function toHeaders(input: HeadersInit | Request): Headers {
  if (input instanceof Request) return new Headers(input.headers);
  return new Headers(input);
}

/**
 * Headers de la petición actual.
 *
 * El SDK core no depende de Next: el caller debe pasarlos. Para Next App Router
 * existe el entrypoint `@alexndh/auth/server/next`, que los resuelve con
 * `next/headers()`.
 */
export function resolveRequestHeaders(options: ServerAuthOptions): Headers {
  if (!options.headers) {
    throw new AuthServiceError(
      "Faltan los headers de la petición. En Next usá @alexndh/auth/server/next; en otros frameworks pasá options.headers.",
    );
  }
  return toHeaders(options.headers);
}

export type AuthJsonResponse<T> = {
  data: T;
  status: number;
  setCookies: string[];
};

export async function fetchAuthJson<T>(
  url: string,
  init: RequestInit,
  options: ServerAuthOptions,
): Promise<AuthJsonResponse<T>> {
  const fetchImpl = options.fetch ?? fetch;
  const timeoutMs =
    options.timeoutMs ??
    (Number(process.env.AUTH_TIMEOUT_MS) > 0
      ? Number(process.env.AUTH_TIMEOUT_MS)
      : DEFAULT_TIMEOUT_MS);

  let response: Response;
  let text: string;
  try {
    response = await fetchImpl(url, {
      ...init,
      cache: "no-store",
      signal: AbortSignal.timeout(timeoutMs),
    });
    // Dentro del try: el timeout también puede saltar leyendo el body.
    text = await response.text();
  } catch (error) {
    throw new AuthServiceError(
      `No se pudo contactar el servicio de auth (${url}).`,
      { cause: error },
    );
  }

  const setCookies =
    typeof response.headers.getSetCookie === "function"
      ? response.headers.getSetCookie()
      : [];

  let data: T;
  try {
    data = (text ? JSON.parse(text) : null) as T;
  } catch {
    // Error de un proxy (p. ej. un 502 en HTML): que informe el `status`.
    if (!response.ok) {
      return { data: null as T, status: response.status, setCookies };
    }
    throw new AuthServiceError("El servicio de auth devolvió JSON inválido.", {
      status: response.status,
    });
  }

  return { data, status: response.status, setCookies };
}
