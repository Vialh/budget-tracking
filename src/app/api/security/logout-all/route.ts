import { z } from "zod";
import { logoutAll } from "@/lib/account-security";
import { authBody } from "@/lib/auth-http";
import { api } from "@/lib/http";

export const dynamic = "force-dynamic";
const schema = z.object({}).strict();
export const POST = api(async (request, user) => {
  await authBody(request, schema);
  return Response.json(await logoutAll(user.id, request.headers));
});
