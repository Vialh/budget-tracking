import { z } from "zod";
import { enableTotp } from "@/lib/account-security";
import { authBody } from "@/lib/auth-http";
import { api } from "@/lib/http";

export const dynamic = "force-dynamic";
const schema = z.object({ code: z.string().regex(/^\d{6}$/) }).strict();
export const POST = api(async (request, user) => {
  const { code } = await authBody(request, schema);
  return Response.json(await enableTotp(user.id, code, request.headers));
});
