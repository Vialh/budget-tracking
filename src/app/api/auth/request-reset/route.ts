import { z } from "zod";
import { publicAuthRoute } from "@/lib/auth-http";
import { deferAuthTask } from "@/lib/auth-infrastructure";
import { emailSchema } from "@/lib/auth-policy";
import { requestAccountToken } from "@/lib/auth-tokens";

export const dynamic = "force-dynamic";
const schema = z.object({ email: emailSchema }).strict();

export const POST = publicAuthRoute(
  "request-reset",
  schema,
  ({ email }) => {
    deferAuthTask("RESET_EMAIL_PROCESSING_FAILURE", () =>
      requestAccountToken(email, "RESET_PASSWORD"),
    );
    return {
      message:
        "If the address is eligible, you’ll receive an email with the next step.",
    };
  },
  ({ email }) => email,
);
