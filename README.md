# @alexndh/auth

SDK de autenticación y autorización para las aplicaciones del ecosistema
`*.edualex.uy`. Es un cliente remoto de **auth-v2**: no contiene una segunda
instancia de Better Auth ni acceso a PostgreSQL.

- **`@alexndh/auth/client`** → login, registro, logout, sesión y passkeys en el
  navegador.
- **`@alexndh/auth/server/next`** → `getServerSession`, `getAppAccess`,
  `requireAuth` y `requirePermission` para Next App Router (toma los headers
  de la request automáticamente).
- **`@alexndh/auth/server/node`** → el mismo SDK para servidores Node fuera de
  Next (Express, Hono, bots, jobs); hay que pasarle los headers de la petición.
- **`@alexndh/auth/server`** → igual que el anterior, pero con la barrera
  `server-only`: exige `node --conditions=react-server`.
- **`getUserAppAccess(userId)`** (en todos los entrypoints de servidor) → acceso de
  un usuario por id, sin cookie. Solo servidor-a-servidor.

> ¿Venís de 0.1.x? Ver [Migrar de 0.1.x a 0.2.0](#migrar-de-01x-a-020).

### Qué entrypoint usar

| Dónde corre el código | Importar desde | `--conditions=react-server` |
| --- | --- | --- |
| Navegador | `@alexndh/auth/client` | no |
| Next App Router (servidor) | `@alexndh/auth/server/next` | no, lo aplica Next |
| Express, Hono u otro servidor Node, con cookie del usuario | `@alexndh/auth/server/node` | no |
| Bot o job Node, sin cookie, por `userId` | `@alexndh/auth/server/node` | no |
| Servidor Node que ya usaba el SDK 0.1.x | `@alexndh/auth/server` (sigue funcionando) | **sí** |
| Solo tipos | `@alexndh/auth` (`import type`) | no |

## Instalación

Se instala desde el registry público de npm, sin `.npmrc` especial ni token de
GitHub. Requiere Node 26 o superior.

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

Desde el dominio de una app funcionan estas operaciones de Better Auth:

- `auth.signIn.email(...)`, `auth.signIn.username(...)`, `auth.signIn.social(...)`
- `auth.signUp.email(...)`
- `auth.signOut()`
- `auth.getSession()`, `auth.useSession()`
- `auth.signIn.passkey()`
- `auth.twoFactor.verifyTotp(...)`, `auth.twoFactor.verifyBackupCode(...)`

El resto de los métodos existe en los tipos (`auth.updateUser`,
`auth.twoFactor.enable`, `auth.passkey.addPasskey`, `auth.admin.*`, …), pero
auth-v2 no les responde CORS: desde otro dominio el navegador los bloquea. Para
editar la cuenta, enlazá a `NEXT_PUBLIC_AUTH_URL`. El origen de la app tiene que
estar en los `trustedOrigins` de auth-v2.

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

`permission` se puede omitir, pero no pasar vacío: un permiso en blanco lanza
`AuthServiceError` en lugar de autorizar por la sola membresía.

### Acceso por `userId` (servidor-a-servidor)

Para procesos **sin sesión de navegador** —p. ej. un bot de Telegram o un job
que actúa en nombre de un usuario ya identificado— `getUserAppAccess` consulta
`POST /api/internal/authorize-user` con el token de servicio y el `userId` en el
body. No envía cookie.

```ts
import { getUserAppAccess } from "@alexndh/auth/server/node";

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
> `@alexndh/auth/server/node` no importa `server-only`, así que Next no avisa
> si termina en código de navegador. Usalo solo en procesos Node; dentro de
> Next (route handlers, server actions) importá `getUserAppAccess` desde
> `@alexndh/auth/server/next`.

### Otros frameworks

Usá `@alexndh/auth/server/node` y pasá los headers de la petición. Ejemplo con
Express:

```ts
import { getAppAccessWithHeaders } from "@alexndh/auth/server/node";

app.use(async (req, res, next) => {
  try {
    const { access, setCookies } = await getAppAccessWithHeaders({
      headers: new Headers({ cookie: req.headers.cookie ?? "" }),
    });
    // Si auth-v2 renovó la sesión, propagá la cookie al navegador.
    for (const cookie of setCookies) res.append("set-cookie", cookie);

    if (!access.authenticated) return res.status(401).json({ error: "no_session" });
    if (!access.allowed) return res.status(403).json({ error: access.reason });

    res.locals.access = access;
  } catch (error) {
    // AuthServiceError o cualquier otro fallo: fallar cerrado.
    console.error("[auth]", error);
    return res.status(503).json({ error: "auth_unavailable" });
  }
  next();
});
```

`@alexndh/auth/server` tiene la misma API, pero importa `server-only`: el proceso
debe arrancar con la condición `react-server` (también en `dev`, tests y
Dockerfile):

```bash
node --conditions=react-server server.js
```

Sin `options.headers`, el SDK core lanza `AuthServiceError`: no inventa una
sesión ni deja pasar.

### Manejo de errores

```tsx
import { redirect } from "next/navigation";
import {
  AuthError,
  AuthServiceError,
  requirePermission,
} from "@alexndh/auth/server/next";

export default async function UsersPage() {
  try {
    await requirePermission("users.read");
  } catch (error) {
    if (error instanceof AuthError && error.status === 401) {
      const back = encodeURIComponent("https://mi-app.edualex.uy/users");
      redirect(`${process.env.NEXT_PUBLIC_AUTH_URL}/login?redirect=${back}`);
    }
    if (error instanceof AuthError) {
      // 403: está autenticado pero no autorizado; no lo mandes al login.
      return <p>No tenés acceso: {error.reason}</p>;
    }
    if (error instanceof AuthServiceError) {
      // El auth no respondió o respondió mal: nunca dejar pasar.
      return <p>Servicio no disponible. Probá de nuevo en unos minutos.</p>;
    }
    throw error;
  }

  return <main>Contenido protegido</main>;
}
```

- Toda rama del `catch` tiene que cortar (`return`, `redirect` o `throw`): si
  no, el código protegido se ejecuta igual.
- Decidí con `instanceof`, `status` y `reason`. El texto de `message` puede
  cambiar entre versiones.
- `getServerSession` y `getAppAccess` no lanzan por falta de sesión o permiso:
  revisá `null`, `authenticated` y `allowed`.

## Seguridad

- **`@alexndh/auth/server` importa `server-only`**: Next falla el build si se
  importa desde un Client Component.
  `@alexndh/auth/server/node` no tiene esa barrera: es solo para procesos Node.
- El `AUTH_SERVICE_TOKEN` nunca se envía al navegador.
- Las llamadas servidor-servidor usan `AUTH_INTERNAL_URL` y tienen timeout.
- En los flujos de navegador el `userId` nunca se envía desde la app: auth-v2
  lo deriva de la cookie. La única excepción es `getUserAppAccess`,
  servidor-a-servidor y autenticada con el token de servicio.
- Un token de servicio pertenece a una sola app; pedir otra devuelve 403.
- Ante error de red o 5xx, el SDK lanza `AuthServiceError`: la app debe
  responder 503 y **no** dejar pasar.

## Migrar de 0.1.x a 0.2.0

**No es obligatorio migrar.** Las versiones 0.1.x siguen funcionando: auth-v2 usa
los mismos endpoints, tokens, cookies y variables de entorno. Se recomienda
actualizar porque 0.2.0 corrige casos en los que el SDK no fallaba cerrado.

Un rango `^0.1.x` **no** instala 0.2.0; hay que cambiarlo a mano:

```bash
pnpm add @alexndh/auth@^0.2.0
```

No se quitó ni renombró ninguna función, tipo ni entrypoint.

### Cambios de comportamiento

| Situación | 0.1.x | 0.2.0 |
| --- | --- | --- |
| `permission: ""` o solo espacios | `""` se omitía y autorizaba por la sola membresía | `AuthServiceError`, sin llamar al servidor |
| Usuario baneado con `banExpires` ilegible, en `requireAuth` | dejaba pasar | `AuthError(403, "banned")` |
| La sesión llega sin `session` o sin `user.id` | `TypeError` o datos incompletos | `AuthServiceError` |
| `getUserApps` recibe una respuesta sin `apps` | `[]` | `AuthServiceError` |
| Timeout mientras se lee la respuesta | `TimeoutError` | `AuthServiceError`, con el original en `cause` |
| Error de un proxy en HTML (p. ej. 502) | `AuthServiceError` "JSON inválido" | `AuthServiceError` "El servicio de auth falló…", mismo `status` |

### Novedades

- `@alexndh/auth/server/node`: la misma API que `@alexndh/auth/server`, sin
  necesitar `--conditions=react-server`.
- Ya no se exige una versión de pnpm a quien instala el paquete. Node sigue
  siendo `>=26`.

### Qué revisar en cada app

1. **`package.json`**: la versión pasa a `^0.2.0`. Si la app usa el nombre viejo
   `@alexcuadroo/auth`, cambialo por `@alexndh/auth` en dependencias, imports,
   configuración y Dockerfile, y quitá el `.npmrc` y el token de GitHub Packages
   si no los usa otro paquete.
2. **Permisos**: buscá valores de `permission` que puedan quedar en blanco, como
   una variable de entorno sin definir con `?? ""`. Para pedir solo acceso a la
   app, omití `permission` o pasá `undefined`.
3. **Errores**: todo `catch` alrededor del SDK debe responder 503 ante
   `AuthServiceError` y no dejar pasar. Si había un manejo especial de
   `TimeoutError` o `TypeError` que venían del SDK, ya no hace falta.
4. **Mensajes**: si algún código o test compara `error.message`, pasalo a
   `instanceof`, `status` o `reason`.
5. **`getUserApps`**: si se llama fuera de un `try`, ahora puede lanzar donde
   antes devolvía `[]`.
6. **`--conditions=react-server`** (opcional, solo servidores Node fuera de Next):
   se puede dejar de usar. Primero cambiá **todos** los imports de
   `@alexndh/auth/server` por `@alexndh/auth/server/node`, incluidos los
   `import()` dinámicos y los de tipos. Después quitá el flag de `package.json`,
   Dockerfile, CI y tests, junto con los stubs de `server-only`, salvo que otra
   dependencia los necesite. Si queda algún import de `@alexndh/auth/server`,
   **no quites el flag**: el proceso fallaría al arrancar.

Si la app no cae en ninguno de estos puntos, alcanza con cambiar la versión.
Después corré typecheck y tests, y probá a mano: sin sesión (401), sin permiso
(403) y con el auth caído (503).

## Desarrollo

```bash
pnpm install
pnpm typecheck
pnpm test
pnpm build
```

## Publicación

1. Actualizá `version` en `package.json` y mergeá a `main`.
2. Creá un release en GitHub con el tag `v<version>`. Si no coincide con
   `package.json`, el workflow falla.
3. `.github/workflows/publish.yml` corre typecheck, tests y build, y ejecuta
   `npm stage publish` con trusted publishing: no hace falta un token de npm.
4. Aprobá la versión en npm: queda en espera hasta que un mantenedor del scope
   `@alexndh` la confirma.

## Fuera de alcance

- No incluye una segunda instancia de Better Auth.
- No accede a PostgreSQL.
- No implementa facturación ni webhooks de pago.
