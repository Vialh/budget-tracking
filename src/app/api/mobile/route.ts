import { randomBytes } from "node:crypto";
import { Ratelimit } from "@upstash/ratelimit";
import { recordMobileEvent } from "@/lib/finance/mobile-entry";
import { db } from "@/lib/db";
import { clientIp, HttpError, readJson } from "@/lib/http";
import { current, digest, event, mobileStore, type Device } from "@/lib/mobile";

function reply(status: number, body: object = {}) {
  return Response.json(body, {
    status,
    headers: { "Cache-Control": "no-store" },
  });
}

// No browser cookies or caller-supplied user/account IDs are used by this route.
export async function POST(request: Request) {
  try {
    if (
      request.headers.has("origin") ||
      request.headers.get("content-type")?.split(";")[0] !== "application/json"
    )
      return reply(415);
    const auth = request.headers.get("authorization") ?? "";
    const pair = /^Pair [0-9A-F]{16}$/.test(auth);
    if (!pair && !/^Bearer [0-9a-f]{64}$/.test(auth)) return reply(401);
    const redis = mobileStore();
    const limit = new Ratelimit({
      redis,
      limiter: Ratelimit.slidingWindow(pair ? 10 : 120, "1 m"),
      prefix: pair ? "mobile:codes" : "mobile:sync",
      timeout: 0,
    });
    if (!(await limit.limit(digest(clientIp(request)))).success)
      return reply(429);
    const key =
      (pair ? "mobile:pair:" : "mobile:token:") + digest(auth.split(" ")[1]);
    const device = pair
      ? await redis.getdel<Device>(key)
      : await redis.get<Device>(key);
    if (
      !device ||
      (await redis.get(current(device.userId))) !== device.generation
    )
      return reply(401);
    const { userId, version } = device;
    const owner = await db.user.findFirst({
      where: {
        id: userId,
        sessionVersion: version,
        currency: "PHP",
        emailVerified: { not: null },
      },
      select: { id: true },
    });
    if (!owner) return reply(401);
    if (pair) {
      const token = randomBytes(32).toString("hex");
      await redis.set("mobile:token:" + digest(token), device, {
        ex: 90 * 86400,
      });
      return reply(200, {
        token,
        wallets: device.links.map((link) => link.wallet),
      });
    }
    const body = await readJson(request, 2048);
    if (JSON.stringify(body) === '{"check":true}')
      return reply(200, { ok: true });
    const parsed = event.safeParse(body);
    if (!parsed.success) return reply(400);
    return reply(200, await recordMobileEvent(device, parsed.data));
  } catch (error) {
    return reply(error instanceof HttpError ? error.status : 503);
  }
}
