import { disableTotp, verifySecurityCredentials } from "@/lib/account-security";
import { authBody } from "@/lib/auth-http";
import { credentialsSchema, factorSchema } from "@/lib/auth-policy";
import { api } from "@/lib/http";

export const dynamic = "force-dynamic";
const schema = credentialsSchema.extend({ code: factorSchema });
export const POST = api(async (request, user) => {
  const data = await authBody(request, schema);
  const verified = await verifySecurityCredentials(
    user.id,
    data,
    request.headers,
  );
  return Response.json(await disableTotp(verified, request.headers));
});
