import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";

const enabled =
  process.env.BUDGETLY_DB_TEST === "1" && process.env.NODE_ENV !== "production";

test(
  "a full data export streams multiple pages and excludes other accounts and security secrets",
  { skip: !enabled },
  async () => {
    const { db } = await import("../src/lib/db");
    const { exportAccount } = await import("../src/lib/account-security");
    const marker = randomUUID();
    const user = await db.user.create({
      data: {
        name: "Export fixture",
        email: `export-${marker}@example.test`,
        passwordHash: "fixture-only-unusable-password-hash",
        emailVerified: new Date(),
        totpSecretEncrypted: "fixture-only-encrypted-secret",
      },
    });
    const other = await db.user.create({
      data: {
        name: "Other fixture",
        email: `other-${marker}@example.test`,
        passwordHash: "fixture-only-unusable-password-hash",
      },
    });
    try {
      const account = await db.account.create({
        data: { userId: user.id, name: "Fixture wallet", type: "cash" },
      });
      await db.account.create({
        data: { userId: other.id, name: "Unrelated wallet", type: "cash" },
      });
      await db.transaction.createMany({
        data: Array.from({ length: 205 }, (_, index) => ({
          userId: user.id,
          accountId: account.id,
          type: "expense",
          amount: index + 1,
          date: new Date("2026-01-01"),
        })),
      });
      const response = await exportAccount(user, new Headers());
      assert.equal(response.headers.get("cache-control"), "no-store");
      assert.match(
        response.headers.get("content-disposition") ?? "",
        /attachment/,
      );
      const json = await response.json();
      assert.equal(json.transactions.length, 205);
      assert.deepEqual(
        json.accounts.map(({ name }: { name: string }) => name),
        ["Fixture wallet"],
      );
      assert.equal(json.email, user.email);
      assert.equal(json.passwordHash, undefined);
      assert.equal(json.totpSecretEncrypted, undefined);
      assert.ok(
        json.audits.some(
          ({ event }: { event: string }) => event === "DATA_EXPORT",
        ),
      );
    } finally {
      await db.auditLog.deleteMany({
        where: { userId: { in: [user.id, other.id] } },
      });
      await db.user.deleteMany({ where: { id: { in: [user.id, other.id] } } });
    }
  },
);
