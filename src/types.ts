/**
 * Tipos compartidos entre el cliente y el SDK de servidor.
 *
 * Reflejan el contrato de auth-v2 (`POST /api/internal/authorize` y
 * `GET /api/auth/get-session`). Si el contrato cambia, esta es la única
 * definición que hay que actualizar en las apps.
 */

export type PlatformRole = "admin" | "user";

export type MembershipStatus = "active" | "suspended" | "revoked";

export type AppAccessReason =
  | "no_session"
  | "banned"
  | "invalid_token"
  | "app_not_found"
  | "app_disabled"
  | "membership_missing"
  | "membership_suspended"
  | "membership_revoked"
  | "membership_expired"
  | "permission_denied";

export type SessionUser = {
  id: string;
  name: string;
  email: string;
  emailVerified?: boolean;
  image?: string | null;
  username?: string | null;
  displayUsername?: string | null;
  role: PlatformRole;
  banned?: boolean;
  banReason?: string | null;
  banExpires?: string | null;
  twoFactorEnabled?: boolean;
  createdAt?: string;
  updatedAt?: string;
};

export type Session = {
  session: {
    id: string;
    userId: string;
    expiresAt: string;
    token?: string;
    ipAddress?: string | null;
    userAgent?: string | null;
    createdAt?: string;
    updatedAt?: string;
  };
  user: SessionUser;
};

export type AccessUser = {
  id: string;
  name: string;
  email: string;
  username: string | null;
  image: string | null;
};

export type AppPlan = {
  slug: string;
  name: string;
};

export type AppRole = {
  slug: string;
  name: string;
};

export type MembershipSnapshot = {
  status: MembershipStatus;
  plan: AppPlan | null;
  roles: AppRole[];
  permissions: string[];
  expiresAt: string | null;
};

export type AppSnapshot = {
  id: string;
  slug: string;
  name: string;
  status: "active" | "disabled";
  authzVersion: number;
};

export type AppAccess = {
  authenticated: boolean;
  allowed: boolean;
  reason: AppAccessReason | null;
  app: AppSnapshot | null;
  user?: AccessUser;
  membership?: MembershipSnapshot;
};

/** App accesible para el usuario, usada por la pantalla "Mis apps". */
export type UserApp = {
  app: AppSnapshot & { domain: string | null };
  plan: AppPlan | null;
  roles: AppRole[];
  permissions: string[];
};

export type UserAppsResponse = {
  authenticated: boolean;
  apps: UserApp[];
};

/** Resultado con los `Set-Cookie` de una posible renovación de sesión. */
export type AppAccessResult = {
  access: AppAccess;
  setCookies: string[];
};

export type SessionResult = {
  session: Session | null;
  setCookies: string[];
};
