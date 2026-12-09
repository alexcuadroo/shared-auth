# @alexcuadroo/auth

SDK de autenticación y autorización para las aplicaciones del ecosistema
`*.devalex.lat`. Es un cliente remoto de **auth-v2**: no contiene una segunda
instancia de Better Auth ni acceso a PostgreSQL.

- **`@alexcuadroo/auth/client`** → login, registro, logout, sesión y passkeys en el
  navegador.
- **`@alexcuadroo/auth/server/next`** → `getServerSession`, `getAppAccess`,
  `requireAuth` y `requirePermission` para Next App Router (toma los headers
  de la request automáticamente).
- **`@alexcuadroo/auth/server`** → el mismo SDK para otros frameworks; hay que
  pasarle los headers de la petición.

## Instalación

El paquete se publica en **GitHub Packages**. Creá un `.npmrc` en la app:

```ini
@alexcuadroo:registry=https://npm.pkg.github.com
//npm.pkg.github.com/:_authToken=${GITHUB_TOKEN}
```

Luego:

```bash
pnpm add @alexcuadroo/auth
```

> **Scope:** GitHub Packages exige que el scope coincida con el owner del
> repositorio. `@alexcuadroo` coincide con la cuenta personal `alexcuadroo`.
> Si el paquete se mueve a una organización, hay que actualizar el scope en
> `package.json` y en el `.npmrc`.

## Variables de entorno de la app

```dotenv
NEXT_PUBLIC_AUTH_URL=https://authv2.devalex.lat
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

import { getAuthClient } from "@alexcuadroo/auth/client";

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

Usá siempre `@alexcuadroo/auth/server/next`: resuelve la cookie de la request con
`next/headers()`.

### Server Component

```tsx
import { requirePermission } from "@alexcuadroo/auth/server/next";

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
import { getAppAccessWithHeaders } from "@alexcuadroo/auth/server/next";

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
import { getUserApps } from "@alexcuadroo/auth/server/next";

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

Todas aceptan `options` para override de `appSlug`, `headers`, `serviceToken`,
`internalUrl`, `authUrl` y `timeoutMs`. Si se omiten, usan las variables de
entorno.

### Otros frameworks

Usá `@alexcuadroo/auth/server` y pasá los headers de la petición:

```ts
import { getAppAccess } from "@alexcuadroo/auth/server";

const access = await getAppAccess({
  headers: new Headers({ cookie: request.headers.cookie ?? "" }),
});
```

Sin `options.headers`, el SDK core lanza `AuthServiceError`: no inventa una
sesión ni deja pasar.

### Manejo de errores

```ts
import { AuthError, AuthServiceError } from "@alexcuadroo/auth/server/next";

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

- **`@alexcuadroo/auth/server` importa `server-only`**: Next falla el build si se
  importa desde un Client Component.
- El `AUTH_SERVICE_TOKEN` nunca se envía al navegador.
- Las llamadas servidor-servidor usan `AUTH_INTERNAL_URL` y tienen timeout.
- El `userId` nunca se envía desde la app: auth-v2 lo deriva de la cookie.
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
pnpm build
pnpm publish --no-git-checks
```

Requiere `GITHUB_TOKEN` con permiso `write:packages` y que el scope del paquete
coincida con el owner del repositorio (ver nota arriba).

## Fuera de alcance

- No incluye una segunda instancia de Better Auth.
- No accede a PostgreSQL.
- No implementa facturación ni webhooks de pago.
