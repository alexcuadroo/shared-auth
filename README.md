# @alexndh/auth

SDK de autenticación y autorización para las aplicaciones del ecosistema
`*.edualex.uy`. Es un cliente remoto de **auth-v2**: no contiene una segunda
instancia de Better Auth ni acceso a PostgreSQL.

- **`@alexndh/auth/client`** → login, registro, logout, sesión y passkeys en el
  navegador.
- **`@alexndh/auth/server/next`** → `getServerSession`, `getAppAccess`,
  `requireAuth` y `requirePermission` para Next App Router (toma los headers
  de la request automáticamente).
- **`@alexndh/auth/server`** → el mismo SDK para otros frameworks; hay que
  pasarle los headers de la petición.
- **`getUserAppAccess(userId)`** (en ambos entrypoints de servidor) → acceso de
  un usuario por id, sin cookie. Solo servidor-a-servidor.

## Instalación

Una vez publicado, se instala desde el registry público de npm. No necesitás
configurar un `.npmrc` especial ni usar un token de GitHub:

```bash
pnpm add @alexndh/auth
```

## Variables de entorno de la app

```dotenv
NEXT_PUBLIC_AUTH_URL=https://auth.edualex.uy
AUTH_INTERNAL_URL=http://auth-v2:3000
AUTH_APP_SLUG=auth-test
AUTH_SERVICE_TOKEN=token-de-esta-app
AUTH_TIMEOUT_MS=3000
```

- `AUTH_INTERNAL_URL` tiene prioridad en el servidor (red privada de Dokploy).
- `AUTH_SERVICE_TOKEN` **solo** existe en el servidor. Se crea en
  `auth-v2/admin/apps` y se muestra una única vez.
- `AUTH_APP_SLUG` es el slug de esta app en auth-v2.

## Cliente de navegador

```tsx
"use client";

import { getAuthClient } from "@alexndh/auth/client";

const auth = getAuthClient();

export function LoginForm() {
  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const { error } = await auth.signIn.email({
      email: String(form.get("email")),
      password: String(form.get("password")),
    });
    if (error) {
      // error.code / error.message
      return;
    }
    window.location.href = "/dashboard";
  }

  return (
    <form onSubmit={submit}>
      <input name="email" type="email" required />
      <input name="password" type="password" required />
      <button type="submit">Ingresar</button>
    </form>
  );
}
```

El cliente expone las operaciones estándar de Better Auth:

- `auth.signIn.email(...)`, `auth.signIn.username(...)`, `auth.signIn.social(...)`
- `auth.signUp.email(...)`
- `auth.signOut()`
- `auth.getSession()`, `auth.useSession()`
- `auth.updateUser(...)`
- `auth.twoFactor.*`, `auth.passkey.*`

Si el login requiere 2FA, el cliente redirige por defecto a
`${NEXT_PUBLIC_AUTH_URL}/2fa`. Se puede sobreescribir:

```ts
getAuthClient({ onTwoFactorRedirect: () => { window.location.href = "/2fa"; } });
```

## Servidor (Next.js App Router)

Usá siempre `@alexndh/auth/server/next`: resuelve la cookie de la request con
`next/headers()`.

### Server Component

```tsx
import { requirePermission } from "@alexndh/auth/server/next";

export default async function DashboardPage() {
  const access = await requirePermission("dashboard.read");

  return (
    <main>
      <h1>Hola {access.user?.name}</h1>
      <p>Plan: {access.membership?.plan?.name ?? "sin plan"}</p>
    </main>
  );
}
```

`requirePermission` lanza `AuthError`:

- `status: 401` si no hay sesión (`no_session`).
- `status: 403` si no hay membresía, está suspendida/revocada, venció o falta el
  permiso (`membership_missing`, `permission_denied`, …).

### Route Handler

```ts
import { NextResponse } from "next/server";
import { getAppAccessWithHeaders } from "@alexndh/auth/server/next";

export async function GET() {
  const { access, setCookies } = await getAppAccessWithHeaders();

  if (!access.authenticated) {
    return NextResponse.json({ error: "no_session" }, { status: 401 });
  }
  if (!access.allowed) {
    return NextResponse.json(
      { error: access.reason },
      { status: 403 },
    );
  }

  const response = NextResponse.json({ user: access.user });
  // Si auth-v2 renovó la sesión, propagá la cookie al navegador.
  for (const cookie of setCookies) response.headers.append("set-cookie", cookie);
  return response;
}
```

### Listar las apps del usuario

```tsx
import { getUserApps } from "@alexndh/auth/server/next";

export default async function AppsPage() {
  const apps = await getUserApps();

  return (
    <ul>
      {apps.map(({ app, plan, roles }) => (
        <li key={app.id}>
          {app.name} — {plan?.name ?? "sin plan"} —{" "}
          {roles.map((role) => role.name).join(", ")}
        </li>
      ))}
    </ul>
  );
}
```

### Funciones disponibles

| Función | Devuelve | Lanza |
| --- | --- | --- |
| `getServerSession()` | `Session \| null` | `AuthServiceError` si el auth no responde |
| `getServerSessionWithHeaders()` | `{ session, setCookies }` | idem |
| `getAppAccess()` | `AppAccess` (aunque `allowed` sea `false`) | `AuthServiceError` si el auth no responde |
| `getAppAccessWithHeaders()` | `{ access, setCookies }` | idem |
| `getUserApps()` | `UserApp[]` con las apps accesibles | `AuthServiceError` |
| `requireAuth()` | `Session` | `AuthError(401/403)` |
| `requirePermission(perm)` | `AppAccess` | `AuthError(401/403)` |
| `getUserAppAccess(userId)` | `UserAppAccess` (aunque `allowed` sea `false`) | `AuthServiceError` |

Todas aceptan `options` para override de `appSlug`, `headers`, `serviceToken`,
`internalUrl`, `authUrl` y `timeoutMs`. Si se omiten, usan las variables de
entorno.

### Acceso por `userId` (servidor-a-servidor)

Para procesos **sin sesión de navegador** —p. ej. un bot de Telegram o un job
que actúa en nombre de un usuario ya identificado— `getUserAppAccess` consulta
`POST /api/internal/authorize-user` con el token de servicio y el `userId` en el
body. No envía cookie.

```ts
import { getUserAppAccess } from "@alexndh/auth/server";

const access = await getUserAppAccess(userId, { permission: "ai.generate" });
if (!access.allowed) {
  // access.reason: "membership_missing", "permission_denied", ...
}
const plan = access.membership?.plan?.slug; // "gratis" | "plus" | "pro" | ...
```

Devuelve `UserAppAccess`: la misma forma que `AppAccess`, con
`user?: { id, role, ... }`. Errores: 401 → token rechazado, 403 → el token no
pertenece a esta app, otro no-2xx o respuesta sin `authenticated`/`allowed` →
`AuthServiceError`.

> ⚠️ **Nunca la expongas al navegador** ni la llames con un `userId` que venga
> de un cliente sin verificar: con el token de servicio, auth-v2 confía en el
> `userId` que le pasás. El `userId` tiene que salir de un vínculo que tu
> servidor ya validó (p. ej. la cuenta de Telegram asociada al usuario).
>
> `@alexndh/auth/server` importa `server-only`, que lanza al importarse fuera
> de la condición `react-server`. Dentro de Next (route handlers, server
> actions) funciona; un proceso Node independiente necesita
> `node --conditions=react-server`.

### Otros frameworks

Usá `@alexndh/auth/server` y pasá los headers de la petición:

```ts
import { getAppAccess } from "@alexndh/auth/server";

const access = await getAppAccess({
  headers: new Headers({ cookie: request.headers.cookie ?? "" }),
});
```

Sin `options.headers`, el SDK core lanza `AuthServiceError`: no inventa una
sesión ni deja pasar.

### Manejo de errores

```ts
import { AuthError, AuthServiceError } from "@alexndh/auth/server/next";

try {
  await requirePermission("users.read");
} catch (error) {
  if (error instanceof AuthError && error.status === 401) {
    redirect(`${process.env.NEXT_PUBLIC_AUTH_URL}/login?redirect=${encodeURIComponent(path)}`);
  }
  if (error instanceof AuthError && error.status === 403) {
    // 403: no mostrar el login; el usuario está autenticado pero no autorizado.
  }
  if (error instanceof AuthServiceError) {
    // 503: fallar cerrado, nunca dejar pasar.
  }
}
```

## Seguridad

- **`@alexndh/auth/server` importa `server-only`**: Next falla el build si se
  importa desde un Client Component.
- El `AUTH_SERVICE_TOKEN` nunca se envía al navegador.
- Las llamadas servidor-servidor usan `AUTH_INTERNAL_URL` y tienen timeout.
- En los flujos de navegador el `userId` nunca se envía desde la app: auth-v2
  lo deriva de la cookie. La única excepción es `getUserAppAccess`,
  servidor-a-servidor y autenticada con el token de servicio.
- Un token de servicio pertenece a una sola app; pedir otra devuelve 403.
- Ante error de red o 5xx, el SDK lanza `AuthServiceError`: la app debe
  responder 503 y **no** dejar pasar.

## Desarrollo

```bash
pnpm install
pnpm typecheck
pnpm test
pnpm build
```

## Publicación

```bash
pnpm login
pnpm whoami
pnpm publish --access public
```

El usuario de npm debe tener acceso al scope `@alexndh`. El paquete está
configurado para publicarse en `registry.npmjs.org` con acceso público. No
requiere credenciales ni configuración de GitHub Packages.

## Fuera de alcance

- No incluye una segunda instancia de Better Auth.
- No accede a PostgreSQL.
- No implementa facturación ni webhooks de pago.
