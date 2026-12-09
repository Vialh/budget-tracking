import { z } from "zod";
import { beginTotp, verifySecurityCredentials } from "@/lib/account-security";
import { authBody } from "@/lib/auth-http";
import { passwordSchema } from "@/lib/auth-policy";
import { api } from "@/lib/http";

export const dynamic = "force-dynamic";
const schema = z.object({ password: passwordSchema }).strict();
export const POST = api(async (request, user) => {
  const data = await authBody(request, schema);
  const verified = await verifySecurityCredentials(
    user.id,
    data,
    request.headers,
  );
  return Response.json(await beginTotp(verified));
});
