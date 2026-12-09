import { createAuthClient, type ReactAuthClient } from "better-auth/react";
import {
  adminClient,
  twoFactorClient,
  usernameClient,
} from "better-auth/client/plugins";
import { passkeyClient } from "@better-auth/passkey/client";

/**
 * Cliente de navegador de @alexcuadroo/auth.
 *
 * Es una instancia de Better Auth apuntando al servidor central. No contiene
 * secretos: solo usa la URL pública y la cookie de sesión.
 *
 * Uso:
 *   const auth = getAuthClient();
 *   await auth.signIn.email({ email, password });
 *   await auth.signUp.email({ email, password, name });
 *   await auth.signOut();
 *   const { data } = auth.useSession();
 *
 * El registro, login, logout y consulta de sesión se hacen SIEMPRE contra
 * auth-v2, no contra la app.
 */

export type CreateEduAlexAuthClientOptions = {
  /** Default: `NEXT_PUBLIC_AUTH_URL`. */
  baseURL?: string;
  /**
   * Callback cuando el login requiere 2FA. Si se omite, redirige a
   * `${baseURL}/2fa`, que es la pantalla del auth central.
   */
  onTwoFactorRedirect?: () => void;
};

type ClientPlugins = [
  ReturnType<typeof usernameClient>,
  ReturnType<typeof adminClient>,
  ReturnType<typeof passkeyClient>,
  ReturnType<typeof twoFactorClient>,
];

type AuthResponse<T = unknown> = {
  data: T | null;
  error: { code?: string; message?: string; status?: number } | null;
};

type UsernameSignIn = (data: {
  username: string;
  password: string;
  rememberMe?: boolean;
  callbackURL?: string;
}) => Promise<
  AuthResponse<{ user?: unknown; token?: string; twoFactorRedirect?: boolean }>
>;

type BaseClient = ReactAuthClient<{
  baseURL: string;
  plugins: ClientPlugins;
}>;

/**
 * Cliente tipado con los plugins de auth-v2. La anotación explícita evita que
 * el `.d.ts` dependa de tipos internos de zod que TypeScript no puede nombrar.
 *
 * El helper `ReactAuthClient` no infiere `signIn.username` a partir del tuple
 * de plugins, así que se agrega explícitamente.
 */
export type EduAlexAuthClient = BaseClient & {
  signIn: BaseClient["signIn"] & {
    username: UsernameSignIn;
  };
};

export function createEduAlexAuthClient(
  options: CreateEduAlexAuthClientOptions = {},
): EduAlexAuthClient {
  const baseURL = options.baseURL?.trim() || process.env.NEXT_PUBLIC_AUTH_URL?.trim();
  if (!baseURL) {
    throw new Error(
      "[@alexcuadroo/auth] Falta NEXT_PUBLIC_AUTH_URL. Configurala con la URL pública del servicio de auth.",
    );
  }

  const normalized = baseURL.replace(/\/+$/, "");

  const plugins = [
    usernameClient(),
    adminClient(),
    passkeyClient(),
    twoFactorClient({
      onTwoFactorRedirect() {
        if (options.onTwoFactorRedirect) {
          options.onTwoFactorRedirect();
          return;
        }
        if (typeof window !== "undefined") {
          window.location.href = `${normalized}/2fa`;
        }
      },
    }),
  ] as const;

  return createAuthClient({
    baseURL: normalized,
    // Spread de un tuple readonly a un array mutable: conserva la inferencia
    // de los métodos de cada plugin.
    plugins: [...plugins],
  }) as unknown as EduAlexAuthClient;
}

let defaultClient: EduAlexAuthClient | null = null;

/**
 * Instancia compartida del cliente. Se crea de forma lazy para no romper el
 * build si todavía no existe `NEXT_PUBLIC_AUTH_URL`.
 */
export function getAuthClient(
  options?: CreateEduAlexAuthClientOptions,
): EduAlexAuthClient {
  if (options) return createEduAlexAuthClient(options);
  defaultClient ??= createEduAlexAuthClient();
  return defaultClient;
}
