import { Redis } from "@upstash/redis";
import { createHash } from "node:crypto";
import { env } from "./env";
import { z } from "zod";
import { financeDate, positiveAmount } from "./finance/contracts";

export function mobileStore() {
  const config = env();
  return new Redis({
    url: config.UPSTASH_REDIS_REST_URL,
    token: config.UPSTASH_REDIS_REST_TOKEN,
  });
}
export const digest = (value: string) =>
  createHash("sha256").update(value).digest("hex");
export const provider = z.enum(["GCash", "GoTyme", "MariBank", "Maya"]);
export const links = z
  .array(z.object({ wallet: provider, accountId: z.string().uuid() }).strict())
  .min(1)
  .max(4)
  .refine((items) => new Set(items.map((i) => i.wallet)).size === items.length);
export type Device = {
  userId: string;
  version: number;
  generation: string;
  links: z.infer<typeof links>;
};
export const current = (id: string) => "mobile:current:" + id;

export const event = z
  .object({
    wallet: provider,
    id: z.string().regex(/^[a-f0-9]{64}$/),
    amount: positiveAmount,
    type: z.enum(["income", "expense"]),
    at: z.number().int().positive().safe(),
    entry: z
      .object({
        source: z.enum(["manual", "receipt", "paste", "screenshot"]),
        date: financeDate,
        category: z.enum([
          "Other",
          "Food & Drink",
          "Transportation",
          "Shopping",
          "Education",
          "Subscription",
          "Other income",
          "Salary",
          "Allowance",
          "Investment",
        ]),
        merchant: z
          .string()
          .trim()
          .max(100)
          .refine(
            (value) => !/[\u0000-\u001f\u007f\uD800-\uDFFF]/u.test(value),
          ),
        allowDuplicate: z.boolean(),
      })
      .strict()
      .optional(),
    label: z.enum([
      "Food",
      "Transport",
      "Shopping",
      "Payment",
      "Money received",
    ]),
  })
  .strict();
