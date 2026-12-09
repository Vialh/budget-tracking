import { z } from "zod";
import { publicAuthRoute } from "@/lib/auth-http";
import { newPasswordSchema, tokenSchema } from "@/lib/auth-policy";
import { resetAccountPassword } from "@/lib/auth-tokens";

export const dynamic = "force-dynamic";
const schema = z
  .object({ token: tokenSchema, password: newPasswordSchema })
  .strict();
export const POST = publicAuthRoute(
  "reset",
  schema,
  ({ token, password }, request) =>
    resetAccountPassword(token, password, request.headers),
  ({ token }) => token,
);
