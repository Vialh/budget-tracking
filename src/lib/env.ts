import { z } from "zod";

const postgres = z
  .url()
  .refine((value) =>
    ["postgres:", "postgresql:"].includes(new URL(value).protocol),
  );
const secret = z
  .string()
  .min(32)
  .max(512)
  .refine((value) => new Set(value).size >= 12);
const optional = <T extends z.ZodType>(schema: T) =>
  z.preprocess(
    (value) => (value === "" ? undefined : value),
    schema.optional(),
  );
const httpsUrl = z.url({ protocol: /^https$/ });
const schema = z.object({
  DATABASE_URL: postgres,
  DIRECT_URL: postgres,
  NEXTAUTH_SECRET: secret,
  NEXTAUTH_URL: z.url().refine((value) => {
    const url = new URL(value);
    return (
      !url.username &&
      !url.password &&
      url.origin === value &&
      (url.protocol === "https:" ||
        (!process.env.VERCEL &&
          url.protocol === "http:" &&
          ["localhost", "127.0.0.1"].includes(url.hostname)))
    );
  }),
  ENCRYPTION_KEY: z
    .string()
    .refine(
      (value) =>
        /^[A-Za-z0-9+/]{43}=$/.test(value) &&
        Buffer.from(value, "base64").length === 32,
    ),
  CRON_SECRET: secret,
  UPSTASH_REDIS_REST_URL: httpsUrl,
  UPSTASH_REDIS_REST_TOKEN: z.string().min(16),
  RESEND_API_KEY: z.string().min(12),
  EMAIL_FROM: z.email().max(254),
  ANTHROPIC_API_KEY: optional(z.string().min(12)),
  ANTHROPIC_MODEL: optional(z.string().regex(/^claude-[a-z0-9.-]{3,90}$/)),
  SENTRY_DSN: optional(httpsUrl),
  ALLOW_SEED: optional(z.literal("1")),
});

export function parseEnv(source: Readonly<Record<string, string | undefined>>) {
  const useVercelRedis =
    !source.UPSTASH_REDIS_REST_URL && !source.UPSTASH_REDIS_REST_TOKEN;
  const values = useVercelRedis
    ? {
        ...source,
        UPSTASH_REDIS_REST_URL: source.KV_REST_API_URL,
        UPSTASH_REDIS_REST_TOKEN: source.KV_REST_API_TOKEN,
      }
    : source;
  const result = schema.safeParse(values);
  if (!result.success) {
    const fields = result.error.issues
      .map((issue) => issue.path.join("."))
      .join(", ");
    throw new Error(`Invalid Budgetly environment variables (${fields})`);
  }
  return result.data;
}

let cached: z.output<typeof schema> | undefined;
export function env() {
  cached ??= Object.freeze(parseEnv(process.env));
  return cached;
}
