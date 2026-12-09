import { Prisma } from "@/generated/prisma/client";
import {
  hashPassword,
  verifyPassword,
  type AccountSecurityUser,
} from "@/lib/account-security";
import {
  auditData,
  deferAuthTask,
  sendAccountEmail,
} from "@/lib/auth-infrastructure";
import {
  allowedPassword,
  digestToken,
  issueToken,
  tokenIsActive,
  type AuthTokenPurpose,
} from "@/lib/auth-policy";
import { db } from "@/lib/db";
import { env } from "@/lib/env";
import { HttpError } from "@/lib/http";

const INVALID_TOKEN = "The link or credentials are invalid or expired.";

function uniqueConstraint(error: unknown) {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === "P2002"
  );
}

async function storeToken(
  tx: Prisma.TransactionClient,
  userId: string,
  purpose: AuthTokenPurpose,
  targetEmail: string | null,
) {
  const { token, tokenHash, expiresAt } = issueToken(purpose);
  await tx.verificationToken.upsert({
    where: { userId_purpose: { userId, purpose } },
    create: { userId, purpose, tokenHash, expiresAt, targetEmail },
    update: { tokenHash, expiresAt, targetEmail },
  });
  return token;
}

async function sendToken(
  email: string,
  token: string,
  purpose: AuthTokenPurpose,
) {
  const isReset = purpose === "RESET_PASSWORD";
  const link = new URL(
    isReset ? "/reset-password" : "/verify-email",
    env().NEXTAUTH_URL,
  );
  link.searchParams.set("token", token);

  if (isReset) {
    await sendAccountEmail(
      email,
      "Reset your Budgetly password",
      `Open this link within 30 minutes to choose a new password: ${link}\n\nIf you didn't request this, you can ignore this email.`,
    );
    return;
  }
  await sendAccountEmail(
    email,
    purpose === "CHANGE_EMAIL"
      ? "Confirm your new Budgetly email address"
      : "Verify your Budgetly email address",
    `Open this link within 24 hours and enter your current Budgetly password: ${link}\n\nIf you didn't request this, you can ignore this email.`,
  );
}

export async function registerAccount(
  name: string,
  email: string,
  password: string,
  headers: Headers,
) {
  const passwordHash = await hashPassword(password);
  try {
    const token = await db.$transaction(async (tx) => {
      const user = await tx.user.create({
        data: { name, email, passwordHash },
        select: { id: true },
      });
      const token = await storeToken(tx, user.id, "VERIFY_EMAIL", null);
      await tx.auditLog.create({
        data: auditData("ACCOUNT_REGISTERED", user.id, headers),
      });
      return token;
    });
    await sendToken(email, token, "VERIFY_EMAIL");
  } catch (error) {
    if (!uniqueConstraint(error)) throw error;
  }
}

export async function requestAccountToken(
  email: string,
  purpose: "VERIFY_EMAIL" | "RESET_PASSWORD",
) {
  const user = await db.user.findUnique({
    where: { email },
    select: { id: true, emailVerified: true, sessionVersion: true },
  });
  if (!user || (purpose === "VERIFY_EMAIL" && user.emailVerified)) return;

  const token = await db.$transaction(async (tx) => {
    const current = await tx.user.updateMany({
      where: { id: user.id, email, sessionVersion: user.sessionVersion },
      data: { updatedAt: new Date() },
    });
    if (!current.count) return null;
    return storeToken(tx, user.id, purpose, null);
  });
  if (token) await sendToken(email, token, purpose);
}

export async function requestEmailChange(
  user: AccountSecurityUser,
  newEmail: string,
  headers: Headers,
) {
  if (newEmail === user.email)
    throw new HttpError(400, "Choose a different email address.");
  await db.$transaction(async (tx) => {
    const current = await tx.user.updateMany({
      where: {
        id: user.id,
        sessionVersion: user.sessionVersion,
        email: user.email,
      },
      data: { updatedAt: new Date() },
    });
    if (!current.count)
      throw new HttpError(
        409,
        "Your security settings changed. Sign in again.",
      );
    await tx.auditLog.create({
      data: auditData("EMAIL_CHANGE_REQUESTED", user.id, headers),
    });
  });

  deferAuthTask("EMAIL_CHANGE_DELIVERY_FAILURE", async () => {
    if (
      await db.user.findUnique({
        where: { email: newEmail },
        select: { id: true },
      })
    )
      return;
    const token = await db.$transaction(async (tx) => {
      const current = await tx.user.updateMany({
        where: {
          id: user.id,
          sessionVersion: user.sessionVersion,
          email: user.email,
        },
        data: { updatedAt: new Date() },
      });
      if (!current.count) return null;
      return storeToken(tx, user.id, "CHANGE_EMAIL", newEmail);
    });
    if (token) await sendToken(newEmail, token, "CHANGE_EMAIL");
  });
  return {
    message: "If the address is available, we’ll send a confirmation email.",
  };
}

async function loadToken(token: string) {
  return db.verificationToken.findUnique({
    where: { tokenHash: digestToken(token) },
    select: {
      id: true,
      purpose: true,
      userId: true,
      targetEmail: true,
      expiresAt: true,
      user: {
        select: {
          email: true,
          passwordHash: true,
          emailVerified: true,
          sessionVersion: true,
        },
      },
    },
  });
}

async function consumeToken(
  tx: Prisma.TransactionClient,
  token: string,
  userId: string,
) {
  const result = await tx.verificationToken.deleteMany({
    where: {
      userId,
      tokenHash: digestToken(token),
      expiresAt: { gt: new Date() },
    },
  });
  if (!result.count) throw new HttpError(400, INVALID_TOKEN);
}

export async function confirmEmail(
  token: string,
  password: string,
  headers: Headers,
) {
  const entry = await loadToken(token);
  const validPassword = await verifyPassword(
    password,
    entry?.user.passwordHash,
  );
  if (
    !entry ||
    !validPassword ||
    !tokenIsActive(entry.expiresAt) ||
    entry.purpose === "RESET_PASSWORD"
  ) {
    throw new HttpError(400, INVALID_TOKEN);
  }
  const emailChange = entry.purpose === "CHANGE_EMAIL";
  if (
    emailChange
      ? !entry.targetEmail || !entry.user.emailVerified
      : entry.user.emailVerified
  ) {
    throw new HttpError(400, INVALID_TOKEN);
  }

  try {
    await db.$transaction(async (tx) => {
      const result = await tx.user.updateMany({
        where: {
          id: entry.userId,
          sessionVersion: entry.user.sessionVersion,
          emailVerified: entry.user.emailVerified,
        },
        data: {
          emailVerified: new Date(),
          ...(emailChange && entry.targetEmail
            ? {
                email: entry.targetEmail,
                sessionVersion: { increment: 1 },
                pendingTotpSecretEncrypted: null,
                pendingTotpExpiresAt: null,
              }
            : {}),
        },
      });
      if (!result.count) throw new HttpError(400, INVALID_TOKEN);
      await consumeToken(tx, token, entry.userId);
      if (emailChange) {
        await tx.verificationToken.deleteMany({
          where: { userId: entry.userId },
        });
        await tx.authSession.deleteMany({ where: { userId: entry.userId } });
      }
      await tx.auditLog.create({
        data: auditData(
          emailChange ? "EMAIL_CHANGED" : "EMAIL_VERIFIED",
          entry.userId,
          headers,
        ),
      });
    });
  } catch (error) {
    if (uniqueConstraint(error)) throw new HttpError(400, INVALID_TOKEN);
    throw error;
  }

  if (emailChange) {
    deferAuthTask("EMAIL_CHANGE_NOTICE_FAILURE", () =>
      sendAccountEmail(
        entry.user.email,
        "Budgetly email address changed",
        "Your Budgetly email address changed. If you did not make this change, contact support.",
      ),
    );
  }
  return {
    message: "Your email address has been verified. You can sign in now.",
  };
}

export async function resetAccountPassword(
  token: string,
  password: string,
  headers: Headers,
) {
  const entry = await loadToken(token);
  if (
    !entry ||
    entry.purpose !== "RESET_PASSWORD" ||
    !tokenIsActive(entry.expiresAt)
  ) {
    throw new HttpError(400, INVALID_TOKEN);
  }
  if (
    !allowedPassword(password, entry.user.email) ||
    (await verifyPassword(password, entry.user.passwordHash))
  ) {
    throw new HttpError(
      400,
      "Choose a different password that meets the password requirements.",
    );
  }
  const passwordHash = await hashPassword(password);
  await db.$transaction(async (tx) => {
    const result = await tx.user.updateMany({
      where: { id: entry.userId, sessionVersion: entry.user.sessionVersion },
      data: {
        passwordHash,
        sessionVersion: { increment: 1 },
        failedLogins: 0,
        lockoutCount: 0,
        lockedUntil: null,
        pendingTotpSecretEncrypted: null,
        pendingTotpExpiresAt: null,
      },
    });
    if (!result.count) throw new HttpError(400, INVALID_TOKEN);
    await consumeToken(tx, token, entry.userId);
    await tx.verificationToken.deleteMany({
      where: { userId: entry.userId, purpose: "CHANGE_EMAIL" },
    });
    await tx.authSession.deleteMany({ where: { userId: entry.userId } });
    await tx.auditLog.create({
      data: auditData("PASSWORD_RESET", entry.userId, headers),
    });
  });
  deferAuthTask("PASSWORD_EMAIL_FAILURE", () =>
    sendAccountEmail(
      entry.user.email,
      "Budgetly password reset",
      "Your Budgetly password was reset and your other sessions were signed out.",
    ),
  );
  return { message: "Your password has been reset. You can sign in now." };
}
