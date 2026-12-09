import { createHash } from "node:crypto";
import { isIP } from "node:net";
import { Ratelimit } from "@upstash/ratelimit";
import { Redis } from "@upstash/redis";
import { AuthRequiredError, requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { env } from "@/lib/env";

export class HttpError extends Error {
  constructor(
    public status: number,
    message: string,
    public headers?: HeadersInit,
  ) {
    super(message);
    this.name = "HttpError";
  }
}

export type SessionUser = Awaited<ReturnType<typeof requireUser>>;
const limits = new Map<string, Ratelimit>();

function limiter(key: string, max: number, interval: "1 m" | "1 d") {
  const existing = limits.get(key);
  if (existing) return existing;
  const config = env();
  const rate = new Ratelimit({
    redis: new Redis({
      url: config.UPSTASH_REDIS_REST_URL,
      token: config.UPSTASH_REDIS_REST_TOKEN,
    }),
    limiter: Ratelimit.slidingWindow(max, interval),
    prefix: `budgetly:${key}`,
    timeout: 0,
  });
  limits.set(key, rate);
  return rate;
}

export function clientIp(request: Request) {
  const forwarded = process.env.VERCEL
    ? request.headers.get("x-vercel-forwarded-for")
    : null;
  const ip = forwarded?.split(",")[0]?.trim();
  return ip && isIP(ip) ? ip : "unknown";
}

export async function enforceLimit(
  request: Request,
  policy: "api" | "ai",
  userId: string,
) {
  const ip = clientIp(request);
  const ipKey = createHash("sha256").update(ip).digest("hex");
  const checks =
    policy === "ai"
      ? [
          limiter("ai-user", 10, "1 m").limit(userId),
          limiter("ai-daily", 50, "1 d").limit(userId),
        ]
      : [
          limiter("api-user", 120, "1 m").limit(userId),
          limiter("api-ip", 300, "1 m").limit(ipKey),
        ];
  const results = await Promise.all(checks);
  const denied = results.filter((result) => !result.success);
  if (denied.length) {
    await db.auditLog
      .create({
        data: { userId, event: "RATE_LIMIT", ip, metadata: { policy } },
      })
      .catch(() => {});
    const retryAfter = Math.max(
      ...denied.map((result) => Math.ceil((result.reset - Date.now()) / 1000)),
      1,
    );
    throw new HttpError(429, "Too many requests. Please try again later.", {
      "Retry-After": String(retryAfter),
    });
  }
}

export function verifyMutation(
  request: Request,
  contentType = "application/json",
) {
  const origin = new URL(env().NEXTAUTH_URL);
  if (
    request.headers.get("origin") !== origin.origin ||
    request.headers.get("host") !== origin.host
  ) {
    throw new HttpError(403, "Request origin could not be verified.");
  }
  if (
    request.headers
      .get("content-type")
      ?.split(";", 1)[0]
      ?.trim()
      .toLowerCase() !== contentType
  ) {
    throw new HttpError(415, "Unsupported request format.");
  }
}

export async function readBytes(request: Request, maxBytes: number) {
  const length = request.headers.get("content-length");
  if (length !== null && (!/^\d+$/.test(length) || Number(length) > maxBytes)) {
    throw new HttpError(413, "Request is too large.");
  }
  const reader = request.body?.getReader();
  if (!reader) throw new HttpError(400, "Request body is required.");
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > maxBytes) {
        await reader.cancel();
        throw new HttpError(413, "Request is too large.");
      }
      chunks.push(value);
    }
    return Buffer.concat(chunks, size);
  } finally {
    reader.releaseLock();
  }
}

export async function readJson(
  request: Request,
  maxBytes = 128 * 1024,
): Promise<unknown> {
  const bytes = await readBytes(request, maxBytes);
  try {
    return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch {
    throw new HttpError(400, "Invalid JSON.");
  }
}

export function api(
  handler: (request: Request, user: SessionUser) => Promise<Response>,
  contentType = "application/json",
) {
  return async (request: Request) => {
    let user: SessionUser | undefined;
    try {
      user = await requireUser();
      if (!["GET", "HEAD"].includes(request.method))
        verifyMutation(request, contentType);
      await enforceLimit(request, "api", user.id);
      const response = await handler(request, user);
      response.headers.set("Cache-Control", "no-store");
      return response;
    } catch (error) {
      if (error instanceof AuthRequiredError)
        return Response.json(
          { error: "Sign in required." },
          { status: 401, headers: { "Cache-Control": "no-store" } },
        );
      if (error instanceof HttpError) {
        if (error.status === 403 && user) {
          await db.auditLog
            .create({
              data: {
                userId: user.id,
                event: "AUTHORIZATION_FAILURE",
                ip: clientIp(request),
              },
            })
            .catch(() => {});
        }
        const headers = new Headers(error.headers);
        headers.set("Cache-Control", "no-store");
        return Response.json(
          { error: error.message },
          { status: error.status, headers },
        );
      }
      console.error(
        JSON.stringify({
          event: "api_error",
          name: error instanceof Error ? error.name : "UnknownError",
        }),
      );
      return Response.json(
        { error: "Something went wrong." },
        { status: 500, headers: { "Cache-Control": "no-store" } },
      );
    }
  };
}
