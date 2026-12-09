import { z } from "zod";
import { publicAuthRoute } from "@/lib/auth-http";
import { passwordSchema, tokenSchema } from "@/lib/auth-policy";
import { confirmEmail } from "@/lib/auth-tokens";

export const dynamic = "force-dynamic";
const schema = z
  .object({ token: tokenSchema, password: passwordSchema })
  .strict();
export const POST = publicAuthRoute(
  "verify",
  schema,
  ({ token, password }, request) =>
    confirmEmail(token, password, request.headers),
  ({ token }) => token,
);
