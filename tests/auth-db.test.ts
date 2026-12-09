import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { test } from "node:test";

const enabled =
  process.env.BUDGETLY_DB_TEST === "1" && process.env.NODE_ENV !== "production";

test(
  "email verification enforces password proof, expiry, and atomic single use on PostgreSQL",
  { skip: !enabled },
  async () => {
    const { db } = await import("../src/lib/db");
    const { hashPassword } = await import("../src/lib/account-security");
    const { issueToken } = await import("../src/lib/auth-policy");
    const { confirmEmail } = await import("../src/lib/auth-tokens");
    const id = randomUUID();
    const password = randomBytes(20).toString("hex");
    const headers = new Headers();

    try {
      await db.user.create({
        data: {
          id,
          email: `budgetly-auth-${id}@example.test`,
          name: "Auth test",
          passwordHash: await hashPassword(password),
        },
      });
      const expired = issueToken(
        "VERIFY_EMAIL",
        new Date(Date.now() - 25 * 60 * 60 * 1000),
      );
      await db.verificationToken.create({
        data: {
          userId: id,
          purpose: "VERIFY_EMAIL",
          tokenHash: expired.tokenHash,
          expiresAt: expired.expiresAt,
        },
      });
      await assert.rejects(
        confirmEmail(expired.token, password, headers),
        /invalid or expired/,
      );

      const active = issueToken("VERIFY_EMAIL");
      await db.verificationToken.update({
        where: { userId_purpose: { userId: id, purpose: "VERIFY_EMAIL" } },
        data: { tokenHash: active.tokenHash, expiresAt: active.expiresAt },
      });
      await assert.rejects(
        confirmEmail(active.token, randomBytes(20).toString("hex"), headers),
        /invalid or expired/,
      );
      const concurrent = await Promise.allSettled([
        confirmEmail(active.token, password, headers),
        confirmEmail(active.token, password, headers),
      ]);
      assert.equal(
        concurrent.filter((entry) => entry.status === "fulfilled").length,
        1,
      );
      const user = await db.user.findUniqueOrThrow({
        where: { id },
        select: { emailVerified: true },
      });
      assert.ok(user.emailVerified instanceof Date);
      assert.equal(
        await db.verificationToken.count({ where: { userId: id } }),
        0,
      );
    } finally {
      await db.auditLog.deleteMany({ where: { userId: id } });
      await db.user.deleteMany({ where: { id } });
    }
  },
);

test(
  "failed authentication locks the account and forced logout revokes an active JWT",
  { skip: !enabled },
  async () => {
    const { db } = await import("../src/lib/db");
    const { authenticateLogin, hashPassword, logoutAll } =
      await import("../src/lib/account-security");
    const { authOptions } = await import("../src/lib/auth");
    const id = randomUUID();
    const email = `budgetly-auth-${id}@example.test`;
    const password = randomBytes(20).toString("hex");
    const headers = new Headers();

    try {
      await db.user.create({
        data: {
          id,
          email,
          name: "Auth test",
          passwordHash: await hashPassword(password),
          emailVerified: new Date(),
        },
      });
      const wrongPassword = randomBytes(20).toString("hex");
      for (let attempt = 0; attempt < 5; attempt++) {
        assert.equal(
          await authenticateLogin(email, { password: wrongPassword }, headers),
          null,
        );
      }

      const locked = await db.user.findUniqueOrThrow({
        where: { id },
        select: { lockedUntil: true, lockoutCount: true },
      });
      assert.ok(
        locked.lockedUntil &&
          locked.lockedUntil.getTime() > Date.now() + 14 * 60 * 1000,
      );
      assert.equal(locked.lockoutCount, 1);
      assert.equal(await authenticateLogin(email, { password }, headers), null);

      const active = await db.authSession.create({
        data: {
          userId: id,
          sessionVersion: 0,
          expiresAt: new Date(Date.now() + 60_000),
        },
      });
      const validateJwt = authOptions.callbacks?.jwt;
      assert.ok(validateJwt);
      const claims = {
        token: {},
        user: { id, sessionVersion: 0, authSessionId: active.id },
        account: null,
        trigger: "signIn",
      } as const;
      assert.equal((await validateJwt(claims)).profile?.id, id);
      await logoutAll(id, headers);
      await assert.rejects(
        async () => validateJwt(claims),
        /Session is no longer valid/,
      );
      assert.equal(await db.authSession.count({ where: { userId: id } }), 0);
    } finally {
      await db.auditLog.deleteMany({ where: { userId: id } });
      await db.user.deleteMany({ where: { id } });
      await db.$disconnect();
    }
  },
);
