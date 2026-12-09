import assert from "node:assert/strict";
import test from "node:test";
import {
  allowedPassword,
  credentialsSchema,
  issueToken,
  lockoutAfterFailure,
  retryAfterSeconds,
  tokenIsActive,
} from "../src/lib/auth-policy";

test("password policy rejects common strings and email inclusion", () => {
  assert.equal(allowedPassword("password1234", "budget@example.com"), false);
  assert.equal(
    allowedPassword("Safe for BUDGET@example.com!", "budget@example.com"),
    false,
  );
  assert.equal(
    allowedPassword("correct-trout-moonlight", "budget@example.com"),
    true,
  );
});

test("passwords cannot silently exceed the bcrypt byte limit", () => {
  assert.equal(allowedPassword("😀".repeat(19), "budget@example.com"), false);
});

test("credentials reject unknown fields", () => {
  assert.equal(
    credentialsSchema.safeParse({ password: "a".repeat(12), userId: "other" })
      .success,
    false,
  );
});

test("the fifth failure locks the account and repeated lockouts grow", () => {
  const now = new Date("2025-01-01T00:00:00Z");
  assert.deepEqual(lockoutAfterFailure(3, 0, now), {
    failedLogins: 4,
    lockoutCount: 0,
    lockedUntil: null,
  });
  assert.deepEqual(lockoutAfterFailure(4, 0, now), {
    failedLogins: 0,
    lockoutCount: 1,
    lockedUntil: new Date("2025-01-01T00:15:00Z"),
  });
  assert.deepEqual(lockoutAfterFailure(4, 1, now), {
    failedLogins: 0,
    lockoutCount: 2,
    lockedUntil: new Date("2025-01-01T00:30:00Z"),
  });
});

test("reset tokens use a 30-minute expiry and are invalid at the expiry boundary", () => {
  const now = new Date("2025-01-01T00:00:00Z");
  const { token, tokenHash, expiresAt } = issueToken("RESET_PASSWORD", now);
  assert.equal(Buffer.from(token, "base64url").length, 32);
  assert.match(tokenHash, /^[a-f0-9]{64}$/);
  assert.equal(expiresAt.toISOString(), "2025-01-01T00:30:00.000Z");
  assert.equal(
    tokenIsActive(expiresAt, new Date("2025-01-01T00:29:59.999Z")),
    true,
  );
  assert.equal(
    tokenIsActive(expiresAt, new Date("2025-01-01T00:30:00.000Z")),
    false,
  );
});

test("email verification tokens live for 24 hours", () => {
  const now = new Date("2025-01-01T01:00:00Z");
  assert.equal(
    issueToken("VERIFY_EMAIL", now).expiresAt.toISOString(),
    "2025-01-02T01:00:00.000Z",
  );
});

test("rate-limit reset times produce a positive, rounded-up Retry-After", () => {
  assert.equal(retryAfterSeconds(3001, 1000), 3);
  assert.equal(retryAfterSeconds(1000, 3001), 1);
});
