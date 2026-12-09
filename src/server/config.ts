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

type HeadersLike = {
  forEach(callback: (value: string, key: string) => void): void;
};

/**
 * Headers de la petición actual. En Next se obtienen de `next/headers`; en
 * otros entornos se deben pasar explícitamente en `options.headers`.
 */
export async function resolveRequestHeaders(
  options: ServerAuthOptions,
): Promise<Headers> {
  if (options.headers) return toHeaders(options.headers);

  try {
    // Import dinámico por nombre para que el paquete compile sin depender de
    // los tipos internos de Next. En runtime, Next Resuelve `next/headers`.
    const moduleName = "next/headers";
    const nextHeaders = (await import(moduleName)) as {
      headers: () => Promise<HeadersLike>;
    };
    const incoming = await nextHeaders.headers();
    const out = new Headers();
    incoming.forEach((value, key) => out.append(key, value));
    return out;
  } catch {
    // Sin Next (o fuera de una request): no hay cookies que reenviar. El caller
    // debe pasar `headers` si su framework no es Next.
    return new Headers();
  }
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
  try {
    response = await fetchImpl(url, {
      ...init,
      cache: "no-store",
      signal: AbortSignal.timeout(timeoutMs),
    });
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

  const text = await response.text();
  let data: T;
  try {
    data = (text ? JSON.parse(text) : null) as T;
  } catch {
    throw new AuthServiceError("El servicio de auth devolvió JSON inválido.", {
      status: response.status,
    });
  }

  return { data, status: response.status, setCookies };
}
