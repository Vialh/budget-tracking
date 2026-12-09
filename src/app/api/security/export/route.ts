import {
  exportAccount,
  verifySecurityCredentials,
} from "@/lib/account-security";
import { authBody } from "@/lib/auth-http";
import { credentialsSchema } from "@/lib/auth-policy";
import { api } from "@/lib/http";

export const dynamic = "force-dynamic";
export const maxDuration = 60;
export const POST = api(async (request, user) => {
  const data = await authBody(request, credentialsSchema);
  const verified = await verifySecurityCredentials(
    user.id,
    data,
    request.headers,
  );
  return exportAccount(verified, request.headers);
});
