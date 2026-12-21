import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import * as serverEntry from "../src/server/index.js";
import * as nodeEntry from "../src/server/node.js";
import {
  AuthError,
  AuthServiceError,
  getAppAccess,
  getAppAccessWithHeaders,
  getServerSession,
  getUserAppAccess,
  getUserApps,
  requireAuth,
  requirePermission,
} from "../src/server/index.js";
import type { AppAccess, Session, UserAppAccess } from "../src/types.js";

const AUTH_URL = "http://auth.local";

const session: Session = {
  session: {
    id: "s1",
    userId: "u1",
    expiresAt: "2027-01-01T00:00:00.000Z",
  },
  user: {
    id: "u1",
    name: "Ana",
    email: "ana@devalex.lat",
    role: "user",
    banned: false,
    banExpires: null,
    image: null,
    username: "ana",
  },
};

const allowedAccess: AppAccess = {
  authenticated: true,
  allowed: true,
  reason: null,
  app: {
    id: "app1",
    slug: "auth-test",
    name: "App de prueba",
    status: "active",
    authzVersion: 4,
  },
  user: { id: "u1", name: "Ana", email: "ana@devalex.lat", username: "ana", image: null },
  membership: {
    status: "active",
    plan: { slug: "pro", name: "Pro" },
    roles: [{ slug: "editor", name: "Editor" }],
    permissions: ["dashboard.read", "users.read"],
    expiresAt: null,
  },
};

type FetchCall = { url: string; init: RequestInit };

function jsonResponse(
  body: unknown,
  status = 200,
  headers: Record<string, string> = {},
): Response {
  return new Response(body === null ? "null" : JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });
}

function captureFetch(...responses: Response[]): {
  calls: FetchCall[];
  fetchImpl: typeof fetch;
} {
  const calls: FetchCall[] = [];
  let index = 0;
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    calls.push({ url: String(input), init: init ?? {} });
    const response = responses[Math.min(index, responses.length - 1)];
    index += 1;
    return response;
  }) as typeof fetch;
  return { calls, fetchImpl };
}

const cookieHeaders = new Headers({ cookie: "authv2.session_token=abc" });

test("getUserApps lista las apps accesibles del usuario", async () => {
  const apps = [
    {
      app: {
        id: "app1",
        slug: "auth-test",
        name: "App de prueba",
        domain: "testv2.devalex.lat",
        status: "active",
        authzVersion: 9,
      },
      plan: { slug: "pro", name: "Pro" },
      roles: [{ slug: "editor", name: "Editor" }],
      permissions: ["dashboard.read", "users.read"],
    },
  ];

  const { calls, fetchImpl } = captureFetch(
    jsonResponse({ authenticated: true, apps }),
  );

  const result = await getUserApps({
    authUrl: AUTH_URL,
    serviceToken: "service-token",
    headers: cookieHeaders,
    fetch: fetchImpl,
  });

  assert.equal(result.length, 1);
  assert.equal(result[0].app.slug, "auth-test");
  assert.equal(calls[0].url, `${AUTH_URL}/api/internal/apps`);
  assert.equal(calls[0].init.method, "GET");
  assert.equal(
    (calls[0].init.headers as Record<string, string>).authorization,
    "Bearer service-token",
  );
});

test("getUserApps devuelve [] si no hay sesión", async () => {
  const { fetchImpl } = captureFetch(
    jsonResponse({ authenticated: false, apps: [] }),
  );
  const result = await getUserApps({
    authUrl: AUTH_URL,
    serviceToken: "service-token",
    headers: new Headers(),
    fetch: fetchImpl,
  });
  assert.deepEqual(result, []);
});

test("getUserApps falla cerrado con token inválido", async () => {
  await assert.rejects(
    () =>
      getUserApps({
        authUrl: AUTH_URL,
        serviceToken: "bad-token",
        headers: cookieHeaders,
        fetch: captureFetch(jsonResponse({ error: "invalid_service_token" }, 401)).fetchImpl,
      }),
    (error) => error instanceof AuthServiceError && error.status === 401,
  );
});

test("getServerSession sin headers lanza un error de configuración", async () => {
  await assert.rejects(
    () => getServerSession({ authUrl: AUTH_URL }),
    (error) =>
      error instanceof AuthServiceError && /headers/i.test(error.message),
  );
});

test("getServerSession devuelve la sesión y reenvía la cookie", async () => {
  const { calls, fetchImpl } = captureFetch(jsonResponse(session));
  const result = await getServerSession({
    authUrl: AUTH_URL,
    headers: cookieHeaders,
    fetch: fetchImpl,
  });

  assert.equal(result?.user.id, "u1");
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, `${AUTH_URL}/api/auth/get-session`);
  assert.equal(
    (calls[0].init.headers as Record<string, string>).cookie,
    "authv2.session_token=abc",
  );
});

test("getServerSession sin cookie no llama al servidor", async () => {
  let called = false;
  const fetchImpl = (async () => {
    called = true;
    return jsonResponse(null);
  }) as typeof fetch;

  const result = await getServerSession({
    authUrl: AUTH_URL,
    headers: new Headers(),
    fetch: fetchImpl,
  });

  assert.equal(result, null);
  assert.equal(called, false);
});

test("getServerSession usa AUTH_INTERNAL_URL si está configurada", async () => {
  const previous = process.env.AUTH_INTERNAL_URL;
  process.env.AUTH_INTERNAL_URL = "http://auth-v2:3000";
  try {
    const { calls, fetchImpl } = captureFetch(jsonResponse(session));
    await getServerSession({
      authUrl: "https://public.example",
      headers: cookieHeaders,
      fetch: fetchImpl,
    });
    assert.equal(calls[0].url, "http://auth-v2:3000/api/auth/get-session");
  } finally {
    if (previous === undefined) delete process.env.AUTH_INTERNAL_URL;
    else process.env.AUTH_INTERNAL_URL = previous;
  }
});

test("getAppAccess envía token, app, permiso y cookie", async () => {
  const { calls, fetchImpl } = captureFetch(jsonResponse(allowedAccess));

  const access = await getAppAccess({
    authUrl: AUTH_URL,
    appSlug: "auth-test",
    serviceToken: "service-token",
    permission: "users.read",
    headers: cookieHeaders,
    fetch: fetchImpl,
  });

  assert.equal(access.allowed, true);
  assert.equal(access.membership?.plan?.slug, "pro");

  const init = calls[0].init;
  assert.equal(init.method, "POST");
  assert.equal(calls[0].url, `${AUTH_URL}/api/internal/authorize`);
  const headers = init.headers as Record<string, string>;
  assert.equal(headers.authorization, "Bearer service-token");
  assert.equal(headers.cookie, "authv2.session_token=abc");
  assert.deepEqual(JSON.parse(String(init.body)), {
    app: "auth-test",
    permission: "users.read",
  });
});

test("getAppAccessWithHeaders devuelve los Set-Cookie de renovación", async () => {
  const { fetchImpl } = captureFetch(
    jsonResponse(allowedAccess, 200, {
      "set-cookie": "authv2.session_token=new; Path=/; HttpOnly",
    }),
  );

  const result = await getAppAccessWithHeaders({
    authUrl: AUTH_URL,
    appSlug: "auth-test",
    serviceToken: "service-token",
    headers: cookieHeaders,
    fetch: fetchImpl,
  });

  assert.ok(result.setCookies.some((cookie) => cookie.includes("authv2.session_token=new")));
});

test("requireAuth lanza 401 sin sesión", async () => {
  await assert.rejects(
    () =>
      requireAuth({
        authUrl: AUTH_URL,
        headers: new Headers(),
        fetch: captureFetch(jsonResponse(null)).fetchImpl,
      }),
    (error) =>
      error instanceof AuthError &&
      error.status === 401 &&
      error.reason === "no_session",
  );
});

test("requireAuth lanza 403 si la cuenta está baneada", async () => {
  const banned = {
    ...session,
    user: { ...session.user, banned: true, banExpires: null },
  };
  await assert.rejects(
    () =>
      requireAuth({
        authUrl: AUTH_URL,
        headers: cookieHeaders,
        fetch: captureFetch(jsonResponse(banned)).fetchImpl,
      }),
    (error) => error instanceof AuthError && error.status === 403 && error.reason === "banned",
  );
});

test("requireAuth falla cerrado si banExpires es ilegible", async () => {
  const banned = {
    ...session,
    user: { ...session.user, banned: true, banExpires: "no-es-una-fecha" },
  };
  await assert.rejects(
    () =>
      requireAuth({
        authUrl: AUTH_URL,
        headers: cookieHeaders,
        fetch: captureFetch(jsonResponse(banned)).fetchImpl,
      }),
    (error) => error instanceof AuthError && error.status === 403 && error.reason === "banned",
  );
});

test("requireAuth deja pasar si el ban ya venció", async () => {
  const expired = {
    ...session,
    user: { ...session.user, banned: true, banExpires: "2020-01-01T00:00:00.000Z" },
  };
  const result = await requireAuth({
    authUrl: AUTH_URL,
    headers: cookieHeaders,
    fetch: captureFetch(jsonResponse(expired)).fetchImpl,
  });
  assert.equal(result.user.id, "u1");
});

test("getServerSession devuelve null si el servidor responde null", async () => {
  const result = await getServerSession({
    authUrl: AUTH_URL,
    headers: cookieHeaders,
    fetch: captureFetch(jsonResponse(null)).fetchImpl,
  });
  assert.equal(result, null);
});

for (const body of [{}, { session: session.session }, { user: session.user }, "texto", false]) {
  test(`getServerSession rechaza una sesión inválida: ${JSON.stringify(body).slice(0, 30)}`, async () => {
    await assert.rejects(
      () =>
        getServerSession({
          authUrl: AUTH_URL,
          headers: cookieHeaders,
          fetch: captureFetch(jsonResponse(body)).fetchImpl,
        }),
      (error) => error instanceof AuthServiceError && /sesión inválida/.test(error.message),
    );
  });
}

test("getUserApps rechaza una respuesta sin la lista de apps", async () => {
  for (const body of [null, { ok: true }]) {
    await assert.rejects(
      () =>
        getUserApps({
          authUrl: AUTH_URL,
          serviceToken: "service-token",
          headers: cookieHeaders,
          fetch: captureFetch(jsonResponse(body)).fetchImpl,
        }),
      (error) => error instanceof AuthServiceError && /inválida/.test(error.message),
    );
  }
});

test("un permiso en blanco se rechaza sin llamar al servidor", async () => {
  const { calls, fetchImpl } = captureFetch(jsonResponse(allowedAccess));
  const options = {
    authUrl: AUTH_URL,
    appSlug: "auth-test",
    serviceToken: "service-token",
    headers: cookieHeaders,
    fetch: fetchImpl,
  };
  for (const permission of ["", "   "]) {
    for (const call of [
      () => getAppAccess({ ...options, permission }),
      () => getUserAppAccess("u1", { ...options, permission }),
      () => requirePermission(permission, options),
    ]) {
      await assert.rejects(
        call,
        (error) => error instanceof AuthServiceError && /permiso/.test(error.message),
      );
    }
  }
  await assert.rejects(
    () => requirePermission(undefined as unknown as string, options),
    AuthServiceError,
  );
  assert.equal(calls.length, 0);
});

test("un timeout leyendo el body lanza AuthServiceError", async () => {
  const fetchImpl = (async (_input: RequestInfo | URL, init?: RequestInit) => {
    const signal = init!.signal!;
    // AbortSignal.timeout no mantiene vivo el proceso: hace falta otro timer.
    const keepAlive = setTimeout(() => {}, 5_000);
    return new Response(
      new ReadableStream({
        start(controller) {
          signal.addEventListener("abort", () => {
            clearTimeout(keepAlive);
            controller.error(signal.reason);
          });
        },
      }),
    );
  }) as typeof fetch;

  await assert.rejects(
    () =>
      getServerSession({
        authUrl: AUTH_URL,
        headers: cookieHeaders,
        timeoutMs: 20,
        fetch: fetchImpl,
      }),
    (error) =>
      error instanceof AuthServiceError &&
      (error.cause as Error | undefined)?.name === "TimeoutError",
  );
});

test("un 502 con HTML informa que falló el servicio, con su status", async () => {
  await assert.rejects(
    () =>
      getAppAccess({
        authUrl: AUTH_URL,
        appSlug: "auth-test",
        serviceToken: "service-token",
        headers: cookieHeaders,
        fetch: captureFetch(new Response("<html>Bad Gateway</html>", { status: 502 })).fetchImpl,
      }),
    (error) =>
      error instanceof AuthServiceError &&
      error.status === 502 &&
      /falló al autorizar/.test(error.message),
  );
});

test("requirePermission lanza 403 con el motivo cuando falta el permiso", async () => {
  const denied: AppAccess = {
    ...allowedAccess,
    allowed: false,
    reason: "permission_denied",
  };

  await assert.rejects(
    () =>
      requirePermission("users.delete", {
        authUrl: AUTH_URL,
        appSlug: "auth-test",
        serviceToken: "service-token",
        headers: cookieHeaders,
        fetch: captureFetch(jsonResponse(denied)).fetchImpl,
      }),
    (error) =>
      error instanceof AuthError &&
      error.status === 403 &&
      error.reason === "permission_denied" &&
      error.access?.app?.slug === "auth-test",
  );
});

test("requirePermission lanza 401 si no hay sesión", async () => {
  const noSession: AppAccess = {
    authenticated: false,
    allowed: false,
    reason: "no_session",
    app: allowedAccess.app,
  };

  await assert.rejects(
    () =>
      requirePermission("users.read", {
        authUrl: AUTH_URL,
        appSlug: "auth-test",
        serviceToken: "service-token",
        headers: new Headers(),
        fetch: captureFetch(jsonResponse(noSession)).fetchImpl,
      }),
    (error) => error instanceof AuthError && error.status === 401 && error.reason === "no_session",
  );
});

test("getAppAccess falla cerrado si el token de servicio es inválido", async () => {
  await assert.rejects(
    () =>
      getAppAccess({
        authUrl: AUTH_URL,
        appSlug: "auth-test",
        serviceToken: "bad-token",
        headers: cookieHeaders,
        fetch: captureFetch(jsonResponse({ error: "invalid_service_token" }, 401)).fetchImpl,
      }),
    (error) => error instanceof AuthServiceError && error.status === 401,
  );
});

test("getAppAccess falla si el token no pertenece a la app", async () => {
  await assert.rejects(
    () =>
      getAppAccess({
        authUrl: AUTH_URL,
        appSlug: "otra-app",
        serviceToken: "service-token",
        headers: cookieHeaders,
        fetch: captureFetch(jsonResponse({ error: "app_mismatch" }, 403)).fetchImpl,
      }),
    (error) => error instanceof AuthServiceError && error.status === 403,
  );
});

test("getAppAccess exige AUTH_SERVICE_TOKEN", async () => {
  const previous = process.env.AUTH_SERVICE_TOKEN;
  delete process.env.AUTH_SERVICE_TOKEN;
  try {
    await assert.rejects(
      () =>
        getAppAccess({
          authUrl: AUTH_URL,
          appSlug: "auth-test",
          headers: cookieHeaders,
        }),
      (error) => error instanceof AuthServiceError && /AUTH_SERVICE_TOKEN/.test(error.message),
    );
  } finally {
    if (previous !== undefined) process.env.AUTH_SERVICE_TOKEN = previous;
  }
});

const userAccess: UserAppAccess = {
  ...allowedAccess,
  user: { id: "u1", role: "user" },
};

test("getUserAppAccess envía token, app, userId y permiso sin cookie", async () => {
  const { calls, fetchImpl } = captureFetch(jsonResponse(userAccess));

  const access = await getUserAppAccess("u1", {
    authUrl: AUTH_URL,
    appSlug: "auth-test",
    serviceToken: "service-token",
    permission: "users.read",
    fetch: fetchImpl,
  });

  assert.equal(access.allowed, true);
  assert.equal(access.membership?.plan?.slug, "pro");
  assert.equal(access.user?.role, "user");

  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, `${AUTH_URL}/api/internal/authorize-user`);
  const init = calls[0].init;
  assert.equal(init.method, "POST");
  const headers = init.headers as Record<string, string>;
  assert.equal(headers.authorization, "Bearer service-token");
  assert.equal(headers["content-type"], "application/json");
  assert.equal(headers.cookie, undefined);
  assert.deepEqual(JSON.parse(String(init.body)), {
    app: "auth-test",
    userId: "u1",
    permission: "users.read",
  });
});

test("getUserAppAccess omite permission si no se pide", async () => {
  const { calls, fetchImpl } = captureFetch(jsonResponse(userAccess));
  await getUserAppAccess("u1", {
    authUrl: AUTH_URL,
    appSlug: "auth-test",
    serviceToken: "service-token",
    fetch: fetchImpl,
  });
  assert.deepEqual(JSON.parse(String(calls[0].init.body)), {
    app: "auth-test",
    userId: "u1",
  });
});

test("getUserAppAccess devuelve allowed: false sin lanzar", async () => {
  const denied: UserAppAccess = {
    authenticated: true,
    allowed: false,
    reason: "membership_missing",
    app: allowedAccess.app,
    user: { id: "u2", role: "user" },
  };
  const access = await getUserAppAccess("u2", {
    authUrl: AUTH_URL,
    appSlug: "auth-test",
    serviceToken: "service-token",
    fetch: captureFetch(jsonResponse(denied)).fetchImpl,
  });
  assert.equal(access.allowed, false);
  assert.equal(access.reason, "membership_missing");
});

test("getUserAppAccess exige un userId no vacío sin llamar al servidor", async () => {
  let called = false;
  const fetchImpl = (async () => {
    called = true;
    return jsonResponse(userAccess);
  }) as typeof fetch;

  for (const userId of ["", "   "]) {
    await assert.rejects(
      () =>
        getUserAppAccess(userId, {
          authUrl: AUTH_URL,
          appSlug: "auth-test",
          serviceToken: "service-token",
          fetch: fetchImpl,
        }),
      (error) => error instanceof AuthServiceError && /userId/.test(error.message),
    );
  }
  assert.equal(called, false);
});

for (const [status, pattern] of [
  [401, /rechazado/],
  [403, /no pertenece/],
  [500, /falló al autorizar/],
] as const) {
  test(`getUserAppAccess lanza AuthServiceError con ${status}`, async () => {
    await assert.rejects(
      () =>
        getUserAppAccess("u1", {
          authUrl: AUTH_URL,
          appSlug: "auth-test",
          serviceToken: "service-token",
          fetch: captureFetch(jsonResponse({ error: "x" }, status)).fetchImpl,
        }),
      (error) =>
        error instanceof AuthServiceError &&
        error.status === status &&
        pattern.test(error.message),
    );
  });
}

test("getUserAppAccess rechaza una respuesta inválida", async () => {
  await assert.rejects(
    () =>
      getUserAppAccess("u1", {
        authUrl: AUTH_URL,
        appSlug: "auth-test",
        serviceToken: "service-token",
        fetch: captureFetch(jsonResponse({ ok: true })).fetchImpl,
      }),
    (error) => error instanceof AuthServiceError && /inválida/.test(error.message),
  );
});

test("server/node expone lo mismo que server, con las mismas clases de error", () => {
  assert.deepEqual({ ...nodeEntry }, { ...serverEntry });
});

test("server/node carga sin --conditions=react-server; server no", () => {
  // Proceso aparte: el de los tests ya corre con la condición activada.
  const load = (file: string) =>
    spawnSync(
      process.execPath,
      ["--import", "tsx", "--input-type=module", "-e", `await import("./src/server/${file}.ts")`],
      { encoding: "utf8", env: { ...process.env, NODE_OPTIONS: "" } },
    );

  const node = load("node");
  assert.equal(node.status, 0, node.stderr);

  const server = load("index");
  assert.notEqual(server.status, 0);
  assert.match(server.stderr, /Client Component/);
});
