import { randomBytes, randomUUID } from "node:crypto";
import { api, HttpError, readJson } from "@/lib/http";
import { db } from "@/lib/db";
import { current, digest, links, mobileStore, type Device } from "@/lib/mobile";

export const DELETE = api(async (_, user) => {
  await mobileStore().del(current(user.id));
  return Response.json({ ok: true });
});

export const POST = api(async (request, user) => {
  const result = links.safeParse(await readJson(request, 2048));
  if (!result.success) throw new HttpError(400, "Choose at least one wallet.");
  const ids = [...new Set(result.data.map((item) => item.accountId))];
  const owner = await db.user.findUnique({
    where: { id: user.id },
    select: {
      currency: true,
      sessionVersion: true,
      accounts: {
        where: { archivedAt: null, id: { in: ids } },
        select: { id: true },
      },
    },
  });
  if (owner?.currency !== "PHP" || owner.accounts.length !== ids.length)
    throw new HttpError(
      400,
      "Select active accounts and use PHP as your currency.",
    );
  const code = randomBytes(8).toString("hex").toUpperCase();
  const device: Device = {
    userId: user.id,
    version: owner.sessionVersion,
    generation: randomUUID(),
    links: result.data,
  };
  const redis = mobileStore();
  await redis.set("mobile:pair:" + digest(code), device, { ex: 300 });
  await redis.set(current(user.id), device.generation, { ex: 90 * 86400 });
  return Response.json({ code });
});
