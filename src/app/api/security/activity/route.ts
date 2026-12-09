import { currentSessionId } from "@/lib/auth";
import { api, HttpError } from "@/lib/http";
import { db } from "@/lib/db";

export const dynamic = "force-dynamic";
export const GET = api(async (request, user) => {
  if (new URL(request.url).searchParams.size)
    throw new HttpError(400, "Unexpected query parameters.");
  const [profile, sessionId] = await Promise.all([
    db.user.findUnique({
      where: { id: user.id },
      select: {
        totpEnabled: true,
        sessionVersion: true,
        audits: {
          orderBy: { createdAt: "desc" },
          take: 30,
          select: {
            id: true,
            event: true,
            ip: true,
            userAgent: true,
            createdAt: true,
          },
        },
      },
    }),
    currentSessionId(request, user.id),
  ]);
  if (!profile) throw new HttpError(401, "Sign in to continue.");

  const sessions = await db.authSession.findMany({
    where: {
      userId: user.id,
      sessionVersion: profile.sessionVersion,
      expiresAt: { gt: new Date() },
    },
    orderBy: { lastSeenAt: "desc" },
    select: {
      id: true,
      ip: true,
      userAgent: true,
      createdAt: true,
      lastSeenAt: true,
      expiresAt: true,
    },
  });
  return Response.json({
    totpEnabled: profile.totpEnabled,
    events: profile.audits,
    sessions: sessions.map(({ id, ...session }) => ({
      current: id === sessionId,
      ...session,
    })),
  });
});
