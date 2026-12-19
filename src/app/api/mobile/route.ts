import { randomBytes } from "node:crypto";
import { Ratelimit } from "@upstash/ratelimit";
import { balanceChanges } from "@/lib/finance/balance";
import { checkFunds } from "@/lib/finance/funds";
import { serializable } from "@/lib/finance/mutations";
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
    const { id, amount, at, wallet, type, label } = parsed.data;
    if (at > Date.now() + 300000 || at < Date.now() - 31 * 86400000)
      return reply(422);
    const accountId = device.links.find(
      (item) => item.wallet === wallet,
    )?.accountId;
    if (
      !accountId ||
      !(await db.account.findFirst({
        where: { userId, id: accountId, archivedAt: null },
        select: { id: true },
      }))
    )
      return reply(403);
    const name =
      label === "Food"
        ? "Food & Drink"
        : label === "Transport"
          ? "Transportation"
          : label;
    const category =
      type === "expense" && ["Food", "Shopping", "Transport"].includes(label)
        ? await db.category.findFirst({
            where: { userId, type, name },
            select: { id: true },
          })
        : null;
    const date = new Date(
      new Date(at + 8 * 3600000).toISOString().slice(0, 10),
    );
    const result = await serializable(async (tx) => {
      // An offline alert from before a balance check may already be included.
      const review = await tx.walletReconciliation.findFirst({
        where: { userId, accountId, createdAt: { gte: new Date(at) } },
        select: { id: true },
      });
      const inserted = await tx.transaction.createMany({
        data: [
          {
            userId,
            accountId,
            date,
            amount,
            type,
            categoryId: category?.id,
            merchant: wallet + " · " + label,
            note: review
              ? "Earlier Android alert. Check if your reconciliation already includes this payment."
              : "Budgetly Android • " + wallet,
            importKey: "android:" + wallet + ":" + id,
            status: review ? "pending" : "confirmed",
          },
        ],
        skipDuplicates: true,
      });
      if (inserted.count && !review)
        await checkFunds(
          tx,
          userId,
          balanceChanges(null, { accountId, type, amount }),
        );
      return inserted;
    });
    return reply(200, { inserted: result.count });
  } catch (error) {
    return reply(error instanceof HttpError ? error.status : 503);
  }
}
