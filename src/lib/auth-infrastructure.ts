import { AsyncLocalStorage } from "node:async_hooks";
import { createHmac } from "node:crypto";
import { isIP } from "node:net";
import type { Prisma } from "@/generated/prisma/client";
import { Ratelimit } from "@upstash/ratelimit";
import { Redis } from "@upstash/redis";
import { after } from "next/server";
import { Resend } from "resend";
import { retryAfterSeconds } from "@/lib/auth-policy";
import { db } from "@/lib/db";
import { env } from "@/lib/env";
import { HttpError } from "@/lib/http";

export const loginDevice = new AsyncLocalStorage<string>();

export function requestIp(headers: Headers) {
  if (process.env.VERCEL !== "1") return null;
  const ip = headers.get("x-vercel-forwarded-for")?.split(",")[0].trim();
  return ip && isIP(ip) ? ip : null;
}

export function auditData(
  event: string,
  userId: string | null,
  headers: Headers,
  metadata?: Prisma.InputJsonObject,
) {
  return {
    userId,
    event,
    ip: requestIp(headers),
    userAgent:
      headers
        .get("user-agent")
        ?.replace(/\p{Cc}/gu, "")
        .slice(0, 256) || null,
    metadata,
  };
}

export async function writeAudit(
  event: string,
  userId: string | null,
  headers: Headers,
  metadata?: Prisma.InputJsonObject,
) {
  await db.auditLog.create({
    data: auditData(event, userId, headers, metadata),
  });
}

export function authDigest(value: string) {
  return createHmac("sha256", env().NEXTAUTH_SECRET)
    .update(value)
    .digest("hex");
}

let authLimiter: Ratelimit | undefined;

function getLimiter() {
  if (authLimiter) return authLimiter;
  const { UPSTASH_REDIS_REST_URL, UPSTASH_REDIS_REST_TOKEN } = env();
  authLimiter = new Ratelimit({
    redis: new Redis({
      url: UPSTASH_REDIS_REST_URL,
      token: UPSTASH_REDIS_REST_TOKEN,
    }),
    prefix: "budgetly:auth",
    limiter: Ratelimit.slidingWindow(5, "1 m"),
    timeout: 0,
  });
  return authLimiter;
}

export async function checkAuthLimit(
  action: string,
  headers: Headers,
  options: { userId?: string; identity?: string } = {},
) {
  const limiter = getLimiter();
  const identifiers = [`ip:${requestIp(headers) ?? "unknown"}`];
  if (options.userId) identifiers.push(`user:${options.userId}`);
  if (options.identity) identifiers.push(`identity:${options.identity}`);

  const results = await Promise.all(
    identifiers.map((identifier) =>
      limiter.limit(`${action}:${authDigest(identifier)}`),
    ),
  );
  const rejected = results.filter((result) => !result.success);
  if (rejected.length === 0) return;

  await writeAudit("RATE_LIMIT", options.userId ?? null, headers, {
    action,
  }).catch(() => {
    console.error(
      JSON.stringify({ event: "AUTH_AUDIT_FAILURE", operation: "RATE_LIMIT" }),
    );
  });
  const retryAfter = retryAfterSeconds(
    Math.max(...rejected.map((result) => result.reset)),
  );
  throw new HttpError(429, "Too many requests. Please try again later.", {
    "Retry-After": String(retryAfter),
  });
}

export function deferAuthTask(event: string, task: () => Promise<void>) {
  after(async () => {
    try {
      await task();
    } catch {
      console.error(JSON.stringify({ event }));
    }
  });
}

export async function sendAccountEmail(
  to: string,
  subject: string,
  text: string,
) {
  const { RESEND_API_KEY, EMAIL_FROM } = env();
  const { error } = await new Resend(RESEND_API_KEY).emails.send({
    from: EMAIL_FROM,
    to,
    subject,
    text,
  });
  if (error) throw new Error("Account email could not be delivered.");
}
