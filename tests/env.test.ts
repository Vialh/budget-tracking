import assert from "node:assert/strict";
import { test } from "node:test";
import { parseEnv } from "../src/lib/env";

const base = {
  DATABASE_URL: "postgresql://localhost/budgetly",
  DIRECT_URL: "postgresql://localhost/budgetly",
  NEXTAUTH_SECRET: "fixture-auth-abcdEFGH1234567890ijklmnop",
  NEXTAUTH_URL: "https://budgetly.example.test",
  ENCRYPTION_KEY: Buffer.alloc(32).toString("base64"),
  CRON_SECRET: "fixture-cron-abcdefghijklMNOP123456789",
  RESEND_API_KEY: "fixture-email-key",
  EMAIL_FROM: "budgetly@example.test",
  KV_REST_API_URL: "https://redis.example.test",
  KV_REST_API_TOKEN: "fixture-vercel-redis-token",
};

test("accepts the credentials installed by Vercel’s Upstash integration", () => {
  const config = parseEnv(base);
  assert.equal(config.UPSTASH_REDIS_REST_URL, base.KV_REST_API_URL);
  assert.equal(config.UPSTASH_REDIS_REST_TOKEN, base.KV_REST_API_TOKEN);
});

test("prefers the existing direct Upstash configuration when both are present", () => {
  const direct = {
    UPSTASH_REDIS_REST_URL: "https://direct.example.test",
    UPSTASH_REDIS_REST_TOKEN: "fixture-direct-redis-token",
  };
  const config = parseEnv({ ...base, ...direct });
  assert.equal(config.UPSTASH_REDIS_REST_URL, direct.UPSTASH_REDIS_REST_URL);
  assert.equal(
    config.UPSTASH_REDIS_REST_TOKEN,
    direct.UPSTASH_REDIS_REST_TOKEN,
  );
});

test("does not combine credentials from different Redis databases", () => {
  assert.throws(
    () =>
      parseEnv({
        ...base,
        UPSTASH_REDIS_REST_URL: "https://direct.example.test",
      }),
    /UPSTASH_REDIS_REST_TOKEN/,
  );
});
