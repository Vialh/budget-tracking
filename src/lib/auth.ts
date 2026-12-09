import { randomInt } from "node:crypto";
import { setTimeout as wait } from "node:timers/promises";
import { getServerSession, type NextAuthOptions } from "next-auth";
import { getToken } from "next-auth/jwt";
import { NextRequest } from "next/server";
import CredentialsProvider from "next-auth/providers/credentials";
import { authenticateLogin, verifyPassword } from "@/lib/account-security";
import { auditData, writeAudit } from "@/lib/auth-infrastructure";
import { loginSchema } from "@/lib/auth-policy";
import { db } from "@/lib/db";
import { env } from "@/lib/env";

const SESSION_AGE = 7 * 24 * 60 * 60;
const SESSION_TOUCH_INTERVAL = 15 * 60 * 1000;

const sessionFields = {
  id: true,
  name: true,
  email: true,
  currency: true,
  locale: true,
  onboarded: true,
} as const;

type AuthUser = {
  id: string;
  name: string;
  email: string;
  currency: string;
  locale: string;
  onboarded: boolean;
};

declare module "next-auth" {
  interface Session {
    user?: AuthUser;
  }

  interface User {
    sessionVersion?: number;
    authSessionId?: string;
  }
}

declare module "next-auth/jwt" {
  interface JWT {
    sessionVersion?: number;
    authSessionId?: string;
    profile?: AuthUser;
  }
}

export const authOptions: NextAuthOptions = {
  session: { strategy: "jwt", maxAge: SESSION_AGE },
  pages: { signIn: "/login", error: "/login" },
  providers: [
    CredentialsProvider({
      credentials: {
        email: { label: "Email", type: "email" },
        password: { label: "Password", type: "password" },
        code: { label: "Verification code", type: "text" },
      },
      async authorize(input, request) {
        const headers = new Headers();
        for (const name of ["user-agent", "x-vercel-forwarded-for"]) {
          const value = request.headers?.[name];
          if (typeof value === "string") headers.set(name, value);
        }
        const failureDeadline = performance.now() + 900 + randomInt(90);
        try {
          const parsed = loginSchema.safeParse({
            email: input?.email,
            password: input?.password,
            code: input?.code,
          });
          if (parsed.success) {
            const account = await authenticateLogin(
              parsed.data.email,
              parsed.data,
              headers,
            );
            if (account) {
              const { ip, userAgent } = auditData(
                "LOGIN_SUCCESS",
                account.id,
                headers,
              );
              const now = new Date();
              const session = await db.$transaction(async (tx) => {
                await tx.authSession.deleteMany({
                  where: {
                    userId: account.id,
                    OR: [
                      { expiresAt: { lte: now } },
                      { sessionVersion: { lt: account.sessionVersion } },
                    ],
                  },
                });
                return tx.authSession.create({
                  data: {
                    userId: account.id,
                    sessionVersion: account.sessionVersion,
                    ip,
                    userAgent,
                    expiresAt: new Date(now.getTime() + SESSION_AGE * 1000),
                  },
                  select: { id: true },
                });
              });
              return {
                id: account.id,
                name: account.name,
                email: account.email,
                sessionVersion: account.sessionVersion,
                authSessionId: session.id,
              };
            }
          } else {
            await verifyPassword("invalid-credentials");
            await writeAudit("LOGIN_FAILURE", null, headers);
          }
        } catch {
          // Credentials providers can include thrown messages in their redirect URL.
          console.error(JSON.stringify({ event: "CREDENTIALS_CHECK_FAILURE" }));
        }
        await wait(Math.max(0, failureDeadline - performance.now()));
        return null;
      },
    }),
  ],
  callbacks: {
    async redirect({ url }) {
      const origin = env().NEXTAUTH_URL;
      try {
        const destination = new URL(url, origin);
        if (
          destination.origin === origin &&
          !destination.username &&
          !destination.password
        ) {
          return destination.toString();
        }
      } catch {
        return origin;
      }
      return origin;
    },
    async jwt({ token, user }) {
      if (user) {
        token.sub = user.id;
        token.sessionVersion = user.sessionVersion;
        token.authSessionId = user.authSessionId;
      }
      if (
        !token.sub ||
        !token.authSessionId ||
        typeof token.sessionVersion !== "number"
      ) {
        throw new Error("Session is no longer valid.");
      }

      const now = new Date();
      const where = {
        id: token.authSessionId,
        userId: token.sub,
        sessionVersion: token.sessionVersion,
        expiresAt: { gt: now },
        user: {
          sessionVersion: token.sessionVersion,
          emailVerified: { not: null },
        },
      };
      const activeSession = await db.authSession.findFirst({
        where,
        select: { user: { select: sessionFields }, lastSeenAt: true },
      });
      if (!activeSession) throw new Error("Session is no longer valid.");

      const refreshBefore = new Date(now.getTime() - SESSION_TOUCH_INTERVAL);
      if (activeSession.lastSeenAt < refreshBefore) {
        await db.authSession.updateMany({
          where: { ...where, lastSeenAt: { lt: refreshBefore } },
          data: {
            lastSeenAt: now,
            expiresAt: new Date(now.getTime() + SESSION_AGE * 1000),
          },
        });
      }
      token.profile = activeSession.user;
      return token;
    },
    async session({ session, token }) {
      return { expires: session.expires, user: token.profile };
    },
  },
  events: {
    async signOut({ token }) {
      if (!token?.sub || !token.authSessionId) return;
      await db.authSession
        .deleteMany({ where: { userId: token.sub, id: token.authSessionId } })
        .catch(() => {
          console.error(JSON.stringify({ event: "SESSION_SIGN_OUT_FAILURE" }));
        });
    },
  },
  logger: {
    error(code) {
      console.error(JSON.stringify({ event: "AUTH_ERROR", code }));
    },
    warn(code) {
      console.warn(JSON.stringify({ event: "AUTH_WARNING", code }));
    },
  },
};

export class AuthRequiredError extends Error {}

export async function getUser(): Promise<AuthUser | null> {
  env();
  const session = await getServerSession(authOptions);
  return session?.user ?? null;
}

export async function requireUser() {
  const user = await getUser();
  if (!user) throw new AuthRequiredError("Sign in required.");
  return user;
}

export async function currentSessionId(request: Request, userId: string) {
  const { NEXTAUTH_URL, NEXTAUTH_SECRET } = env();
  const cookie = request.headers.get("cookie");
  if (!cookie) return null;
  const token = await getToken({
    req: new NextRequest(NEXTAUTH_URL, { headers: { cookie } }),
    secureCookie: new URL(NEXTAUTH_URL).protocol === "https:",
    secret: NEXTAUTH_SECRET,
  });
  return token?.sub === userId ? (token.authSessionId ?? null) : null;
}
