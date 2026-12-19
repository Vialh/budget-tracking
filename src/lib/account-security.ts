import bcrypt from "bcryptjs";
import type { Prisma } from "@/generated/prisma/client";
import { authenticator } from "otplib";
import { toDataURL } from "qrcode";
import { createHash, randomBytes } from "node:crypto";
import { decryptTotp, encryptTotp, matchingTotpStep } from "@/lib/auth-crypto";
import {
  auditData,
  authDigest,
  checkAuthLimit,
  deferAuthTask,
  loginDevice,
  sendAccountEmail,
  writeAudit,
} from "@/lib/auth-infrastructure";
import {
  allowedPassword,
  lockoutAfterFailure,
  tokenIsActive,
} from "@/lib/auth-policy";
import { db } from "@/lib/db";
import { env } from "@/lib/env";
import { HttpError } from "@/lib/http";

const accountSecuritySelect = {
  id: true,
  email: true,
  name: true,
  emailVerified: true,
  passwordHash: true,
  sessionVersion: true,
  failedLogins: true,
  lockedUntil: true,
  lockoutCount: true,
  totpEnabled: true,
  totpSecretEncrypted: true,
  lastTotpStep: true,
  pendingTotpSecretEncrypted: true,
  pendingTotpExpiresAt: true,
} satisfies Prisma.UserSelect;
export type AccountSecurityUser = Prisma.UserGetPayload<{
  select: typeof accountSecuritySelect;
}>;
type Credentials = { password: string; code?: string };

const BCRYPT_COST = 12;
const DUMMY_HASH =
  "$2b$12$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
const REAUTH_MESSAGE = "We could not verify your credentials.";
const STALE_MESSAGE = "Your security settings changed. Sign in again.";

export function hashPassword(password: string) {
  return bcrypt.hash(password, BCRYPT_COST);
}

export function verifyPassword(password: string, storedHash?: string) {
  return bcrypt.compare(password, storedHash ?? DUMMY_HASH);
}

function encryptionKey() {
  return Buffer.from(env().ENCRYPTION_KEY, "base64");
}

function accountState(user: AccountSecurityUser) {
  return { id: user.id, sessionVersion: user.sessionVersion };
}

function backupDigest(userId: string, code: string) {
  return createHash("sha256")
    .update(`backup:${userId}:${code.replaceAll("-", "").toLowerCase()}`)
    .digest("hex");
}

async function recordFailure(
  user: AccountSecurityUser,
  headers: Headers,
  auditEvent: string,
) {
  for (let retry = 0; retry < 8; retry++) {
    const current = await db.user.findUnique({
      where: accountState(user),
      select: accountSecuritySelect,
    });
    if (!current) return;
    const now = new Date();
    if (current.lockedUntil && tokenIsActive(current.lockedUntil, now)) {
      await writeAudit(auditEvent, user.id, headers);
      return;
    }

    const next = lockoutAfterFailure(
      current.failedLogins,
      current.lockoutCount,
      now,
    );
    const updated = await db.$transaction(async (tx) => {
      const result = await tx.user.updateMany({
        where: {
          ...accountState(current),
          failedLogins: current.failedLogins,
          lockedUntil: current.lockedUntil,
        },
        data: next,
      });
      if (!result.count) return false;
      await tx.auditLog.create({
        data: auditData(auditEvent, user.id, headers),
      });
      if (next.lockedUntil) {
        await tx.auditLog.create({
          data: auditData("ACCOUNT_LOCKOUT", user.id, headers),
        });
      }
      return true;
    });
    if (updated) return;
  }
  await writeAudit(auditEvent, user.id, headers);
}

async function verifyFactor(user: AccountSecurityUser, code?: string) {
  if (!user.totpEnabled) return { verified: true };
  if (!user.totpSecretEncrypted || !code) return { verified: false };

  const secret = decryptTotp(
    user.totpSecretEncrypted,
    user.id,
    encryptionKey(),
  );
  const step = matchingTotpStep(secret, code);
  if (step !== null && step > (user.lastTotpStep ?? -1))
    return { verified: true, step };
  if (!/^(?:[0-9a-f]{20}|[0-9a-f]{4}(?:-[0-9a-f]{4}){4})$/i.test(code)) {
    return { verified: false };
  }
  const codeHash = backupDigest(user.id, code);
  const backup = await db.backupCode.findUnique({
    where: { userId_codeHash: { userId: user.id, codeHash } },
    select: { id: true },
  });
  return { verified: Boolean(backup), backupId: backup?.id };
}

class RejectedCredentials extends Error {}

async function authenticate(
  user: AccountSecurityUser | null,
  credentials: Credentials,
  headers: Headers,
  operation: "login" | "reauth",
) {
  const passwordMatches = await verifyPassword(
    credentials.password,
    user?.passwordHash,
  );
  const failedEvent =
    operation === "login" ? "LOGIN_FAILURE" : "REAUTH_FAILURE";

  if (
    !user?.emailVerified ||
    (user.lockedUntil && tokenIsActive(user.lockedUntil))
  ) {
    await writeAudit(failedEvent, user?.id ?? null, headers);
    return null;
  }

  const factor = passwordMatches
    ? await verifyFactor(user, credentials.code)
    : { verified: false };
  if (!passwordMatches || !factor.verified) {
    await recordFailure(user, headers, failedEvent);
    return null;
  }

  const login = operation === "login";
  const deviceId = loginDevice.getStore();
  const device =
    login && deviceId && /^[a-zA-Z0-9_-]{43}$/.test(deviceId)
      ? authDigest(`device:${user.id}:${deviceId}`)
      : null;

  try {
    const newDevice = await db.$transaction(async (tx) => {
      const updated = await tx.user.updateMany({
        where: {
          ...accountState(user),
          lockedUntil: user.lockedUntil,
          ...(factor.step !== undefined
            ? {
                OR: [
                  { lastTotpStep: null },
                  { lastTotpStep: { lt: factor.step } },
                ],
              }
            : {}),
        },
        data: {
          failedLogins: 0,
          lockoutCount: 0,
          lockedUntil: null,
          ...(factor.step !== undefined ? { lastTotpStep: factor.step } : {}),
        },
      });
      if (!updated.count) throw new RejectedCredentials();
      if (factor.backupId) {
        const deleted = await tx.backupCode.deleteMany({
          where: { id: factor.backupId, userId: user.id },
        });
        if (!deleted.count) throw new RejectedCredentials();
        await tx.auditLog.create({
          data: auditData("BACKUP_CODE_USED", user.id, headers),
        });
      }

      if (!login) return false;
      const knownDevice =
        device &&
        (await tx.auditLog.findFirst({
          where: {
            event: "LOGIN_SUCCESS",
            userId: user.id,
            metadata: { path: ["device"], equals: device },
          },
          select: { id: true },
        }));
      await tx.auditLog.create({
        data: auditData(
          "LOGIN_SUCCESS",
          user.id,
          headers,
          device ? { device } : undefined,
        ),
      });
      return !knownDevice;
    });

    if (newDevice) {
      deferAuthTask("NEW_DEVICE_EMAIL_FAILURE", () =>
        sendAccountEmail(
          user.email,
          "New Budgetly sign-in",
          "Your Budgetly account was signed in on a new browser. If this wasn't you, change your password and use Log out of all devices in Security & Privacy.",
        ),
      );
    }
    return user;
  } catch (error) {
    if (!(error instanceof RejectedCredentials)) throw error;
    await writeAudit(failedEvent, user.id, headers);
    return null;
  }
}

export async function authenticateLogin(
  email: string,
  credentials: Credentials,
  headers: Headers,
) {
  const user = await db.user.findUnique({
    where: { email },
    select: accountSecuritySelect,
  });
  return authenticate(user, credentials, headers, "login");
}

export async function verifySecurityCredentials(
  userId: string,
  credentials: Credentials,
  headers: Headers,
) {
  await checkAuthLimit("reauth", headers, { userId });
  const user = await db.user.findUnique({
    where: { id: userId },
    select: accountSecuritySelect,
  });
  const verified = await authenticate(user, credentials, headers, "reauth");
  if (!verified) throw new HttpError(403, REAUTH_MESSAGE);
  return verified;
}

export async function beginTotp(user: AccountSecurityUser) {
  if (user.totpEnabled)
    throw new HttpError(409, "Two-factor authentication is already enabled.");
  const secret = authenticator.generateSecret(20);
  const qrCode = await toDataURL(
    authenticator.keyuri(user.email, "Budgetly", secret),
    {
      errorCorrectionLevel: "M",
      width: 256,
    },
  );
  const updated = await db.user.updateMany({
    where: { ...accountState(user), totpEnabled: false },
    data: {
      pendingTotpSecretEncrypted: encryptTotp(secret, user.id, encryptionKey()),
      pendingTotpExpiresAt: new Date(Date.now() + 10 * 60_000),
    },
  });
  if (!updated.count) throw new HttpError(409, STALE_MESSAGE);
  return { qrCode, secret };
}

export async function enableTotp(
  userId: string,
  code: string,
  headers: Headers,
) {
  await checkAuthLimit("totp-enable", headers, { userId });
  const user = await db.user.findUnique({
    where: { id: userId },
    select: accountSecuritySelect,
  });
  const now = new Date();
  if (
    !user?.pendingTotpSecretEncrypted ||
    user.totpEnabled ||
    !user.pendingTotpExpiresAt ||
    !tokenIsActive(user.pendingTotpExpiresAt, now)
  ) {
    throw new HttpError(400, "Start two-factor setup again.");
  }
  const secret = decryptTotp(
    user.pendingTotpSecretEncrypted,
    user.id,
    encryptionKey(),
  );
  const step = matchingTotpStep(secret, code, now.getTime());
  if (step === null) {
    await writeAudit("TOTP_SETUP_FAILURE", userId, headers);
    throw new HttpError(400, "Enter a current authenticator code.");
  }
  const backupCodes = Array.from({ length: 10 }, () => {
    const code = randomBytes(10).toString("hex").toUpperCase();
    return [
      code.slice(0, 4),
      code.slice(4, 8),
      code.slice(8, 12),
      code.slice(12, 16),
      code.slice(16),
    ].join("-");
  });
  await db.$transaction(async (tx) => {
    const updated = await tx.user.updateMany({
      where: {
        ...accountState(user),
        totpEnabled: false,
        pendingTotpSecretEncrypted: user.pendingTotpSecretEncrypted,
        pendingTotpExpiresAt: { gt: now },
      },
      data: {
        totpSecretEncrypted: user.pendingTotpSecretEncrypted,
        pendingTotpSecretEncrypted: null,
        pendingTotpExpiresAt: null,
        totpEnabled: true,
        lastTotpStep: step,
        sessionVersion: { increment: 1 },
      },
    });
    if (!updated.count) throw new HttpError(409, STALE_MESSAGE);
    await tx.backupCode.deleteMany({ where: { userId } });
    await tx.backupCode.createMany({
      data: backupCodes.map((backupCode) => ({
        userId,
        codeHash: backupDigest(userId, backupCode),
      })),
    });
    await tx.authSession.deleteMany({ where: { userId } });
    await tx.auditLog.create({
      data: auditData("TOTP_ENABLED", userId, headers),
    });
  });
  deferAuthTask("TOTP_EMAIL_FAILURE", () =>
    sendAccountEmail(
      user.email,
      "Budgetly two-factor authentication enabled",
      "Two-factor authentication is now enabled on your Budgetly account.",
    ),
  );
  return { backupCodes, reauthenticate: true };
}

export async function disableTotp(user: AccountSecurityUser, headers: Headers) {
  if (!user.totpEnabled)
    throw new HttpError(409, "Two-factor authentication is already disabled.");
  await db.$transaction(async (tx) => {
    const updated = await tx.user.updateMany({
      where: { ...accountState(user), totpEnabled: true },
      data: {
        totpEnabled: false,
        totpSecretEncrypted: null,
        lastTotpStep: null,
        pendingTotpSecretEncrypted: null,
        pendingTotpExpiresAt: null,
        sessionVersion: { increment: 1 },
      },
    });
    if (!updated.count) throw new HttpError(409, STALE_MESSAGE);
    await tx.backupCode.deleteMany({ where: { userId: user.id } });
    await tx.authSession.deleteMany({ where: { userId: user.id } });
    await tx.auditLog.create({
      data: auditData("TOTP_DISABLED", user.id, headers),
    });
  });
  deferAuthTask("TOTP_EMAIL_FAILURE", () =>
    sendAccountEmail(
      user.email,
      "Budgetly two-factor authentication disabled",
      "Two-factor authentication was disabled on your Budgetly account.",
    ),
  );
  return { reauthenticate: true };
}

export async function changePassword(
  user: AccountSecurityUser,
  password: string,
  headers: Headers,
) {
  if (
    !allowedPassword(password, user.email) ||
    (await verifyPassword(password, user.passwordHash))
  ) {
    throw new HttpError(
      400,
      "Choose a different password that meets the password requirements.",
    );
  }
  const passwordHash = await hashPassword(password);
  await db.$transaction(async (tx) => {
    const updated = await tx.user.updateMany({
      where: accountState(user),
      data: {
        passwordHash,
        sessionVersion: { increment: 1 },
        pendingTotpSecretEncrypted: null,
        pendingTotpExpiresAt: null,
      },
    });
    if (!updated.count) throw new HttpError(409, STALE_MESSAGE);
    await tx.verificationToken.deleteMany({ where: { userId: user.id } });
    await tx.authSession.deleteMany({ where: { userId: user.id } });
    await tx.auditLog.create({
      data: auditData("PASSWORD_CHANGED", user.id, headers),
    });
  });
  deferAuthTask("PASSWORD_EMAIL_FAILURE", () =>
    sendAccountEmail(
      user.email,
      "Budgetly password changed",
      "Your Budgetly password changed. If you didn't make this change, reset your password immediately.",
    ),
  );
  return { reauthenticate: true };
}

export async function logoutAll(userId: string, headers: Headers) {
  await db.$transaction(async (tx) => {
    const updated = await tx.user.updateMany({
      where: { id: userId },
      data: {
        sessionVersion: { increment: 1 },
        pendingTotpSecretEncrypted: null,
        pendingTotpExpiresAt: null,
      },
    });
    if (!updated.count) throw new HttpError(401, "Sign in to continue.");
    await tx.authSession.deleteMany({ where: { userId } });
    await tx.auditLog.create({
      data: auditData("SESSIONS_REVOKED", userId, headers),
    });
  });
  return { reauthenticate: true };
}

export async function deleteAccount(user: AccountSecurityUser) {
  await db.$transaction(async (tx) => {
    await tx.auditLog.deleteMany({ where: { userId: user.id } });
    const deleted = await tx.user.deleteMany({ where: accountState(user) });
    if (!deleted.count) throw new HttpError(409, STALE_MESSAGE);
    await tx.auditLog.create({ data: { event: "ACCOUNT_DELETED" } });
  });
  return { reauthenticate: true };
}

type OwnedPage = {
  where: { userId: string; id?: { gt: string } };
  orderBy: { id: "asc" };
  take: number;
};

function exportPages<T extends { id: string }>(
  userId: string,
  getPage: (options: OwnedPage) => Promise<T[]>,
  serialize: (row: T) => unknown = (row) => row,
) {
  return async function* () {
    const pageSize = 200;
    let after: string | undefined;
    let separator = "";
    for (;;) {
      const rows = await getPage({
        where: { userId, id: after ? { gt: after } : undefined },
        orderBy: { id: "asc" },
        take: pageSize,
      });
      if (!rows.length) return;
      yield (
        separator + rows.map((row) => JSON.stringify(serialize(row))).join(",")
      );
      if (rows.length < pageSize) return;
      after = rows.at(-1)?.id;
      separator = ",";
    }
  };
}

export async function exportAccount(
  user: AccountSecurityUser,
  headers: Headers,
) {
  const profile = await db.$transaction(async (tx) => {
    const selected = await tx.user.findUnique({
      where: accountState(user),
      select: {
        name: true,
        email: true,
        emailVerified: true,
        currency: true,
        locale: true,
        theme: true,
        notificationsEnabled: true,
        onboarded: true,
        createdAt: true,
      },
    });
    if (!selected) throw new HttpError(409, STALE_MESSAGE);
    await tx.auditLog.create({
      data: auditData("DATA_EXPORT", user.id, headers),
    });
    return selected;
  });

  const userId = user.id;
  const collections = [
    ["accounts", exportPages(userId, (args) => db.account.findMany(args))],
    [
      "reconciliations",
      exportPages(userId, (args) => db.walletReconciliation.findMany(args)),
    ],
    ["categories", exportPages(userId, (args) => db.category.findMany(args))],
    [
      "transactions",
      exportPages(userId, (args) => db.transaction.findMany(args)),
    ],
    ["budgets", exportPages(userId, (args) => db.budget.findMany(args))],
    [
      "recurringRules",
      exportPages(userId, (args) => db.recurringRule.findMany(args)),
    ],
    ["goals", exportPages(userId, (args) => db.savingsGoal.findMany(args))],
    [
      "contributions",
      exportPages(userId, (args) => db.goalContribution.findMany(args)),
    ],
    [
      "categoryRules",
      exportPages(userId, (args) => db.categoryRule.findMany(args)),
    ],
    [
      "notifications",
      exportPages(userId, (args) => db.notification.findMany(args)),
    ],
    [
      "audits",
      exportPages(
        userId,
        (args) =>
          db.auditLog.findMany({
            ...args,
            select: {
              id: true,
              event: true,
              ip: true,
              userAgent: true,
              createdAt: true,
            },
          }),
        ({ event, ip, userAgent, createdAt }) => ({
          event,
          ip,
          userAgent,
          createdAt,
        }),
      ),
    ],
    [
      "authSessions",
      exportPages(
        userId,
        (args) =>
          db.authSession.findMany({
            ...args,
            select: {
              id: true,
              ip: true,
              userAgent: true,
              createdAt: true,
              lastSeenAt: true,
              expiresAt: true,
            },
          }),
        ({ ip, userAgent, createdAt, lastSeenAt, expiresAt }) => ({
          ip,
          userAgent,
          createdAt,
          lastSeenAt,
          expiresAt,
        }),
      ),
    ],
  ] as const;

  async function* serialize() {
    yield JSON.stringify(profile).slice(0, -1);
    for (const [name, pages] of collections) {
      yield `,${JSON.stringify(name)}:[`;
      yield* pages();
      yield "]";
    }
    yield "}";
  }

  const encoder = new TextEncoder();
  const chunks = serialize();
  return new Response(
    new ReadableStream<Uint8Array>({
      async pull(controller) {
        try {
          const item = await chunks.next();
          if (item.done) controller.close();
          else controller.enqueue(encoder.encode(item.value));
        } catch {
          console.error(JSON.stringify({ event: "DATA_EXPORT_STREAM_FAILED" }));
          controller.error(new Error("The download was interrupted."));
        }
      },
      async cancel() {
        await chunks.return(undefined);
      },
    }),
    {
      headers: {
        "Cache-Control": "no-store",
        "Content-Type": "application/json; charset=utf-8",
        "Content-Disposition": 'attachment; filename="budgetly-data.json"',
      },
    },
  );
}
