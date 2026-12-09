import { z } from "zod";
import { publicAuthRoute } from "@/lib/auth-http";
import { deferAuthTask } from "@/lib/auth-infrastructure";
import {
  allowedPassword,
  emailSchema,
  newPasswordSchema,
} from "@/lib/auth-policy";
import { registerAccount } from "@/lib/auth-tokens";
import { HttpError } from "@/lib/http";

export const dynamic = "force-dynamic";
const schema = z
  .object({
    name: z
      .string()
      .trim()
      .min(1)
      .max(80)
      .refine((name) => !/\p{Cc}/u.test(name)),
    email: emailSchema,
    password: newPasswordSchema,
  })
  .strict();

export const POST = publicAuthRoute(
  "register",
  schema,
  ({ name, email, password }, request) => {
    if (!allowedPassword(password, email))
      throw new HttpError(
        400,
        "Choose a password that meets the password requirements.",
      );
    deferAuthTask("REGISTRATION_PROCESSING_FAILURE", () =>
      registerAccount(name, email, password, request.headers),
    );
    return {
      message:
        "If the address is eligible, you’ll receive an email with the next step.",
    };
  },
  ({ email }) => email,
);
