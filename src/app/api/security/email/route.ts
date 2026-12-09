import { verifySecurityCredentials } from "@/lib/account-security";
import { authBody } from "@/lib/auth-http";
import { credentialsSchema, emailSchema } from "@/lib/auth-policy";
import { requestEmailChange } from "@/lib/auth-tokens";
import { api } from "@/lib/http";

export const dynamic = "force-dynamic";
const schema = credentialsSchema.extend({ newEmail: emailSchema });
export const POST = api(async (request, user) => {
  const data = await authBody(request, schema);
  const verified = await verifySecurityCredentials(
    user.id,
    data,
    request.headers,
  );
  return Response.json(
    await requestEmailChange(verified, data.newEmail, request.headers),
  );
});
