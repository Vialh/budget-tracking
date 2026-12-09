import { createHash, randomBytes } from "node:crypto";
import { z } from "zod";

export const emailSchema = z
  .string()
  .trim()
  .max(254)
  .email()
  .transform((email) => email.toLowerCase());
export const passwordSchema = z
  .string()
  .min(1)
  .max(72)
  .refine((password) => Buffer.byteLength(password) <= 72);
export const newPasswordSchema = passwordSchema.refine(
  (password) => Array.from(password).length >= 12,
);
export const factorSchema = z
  .string()
  .trim()
  .max(24)
  .refine((code) =>
    /^(?:\d{6}|[0-9a-f]{20}|[0-9a-f]{4}(?:-[0-9a-f]{4}){4})$/i.test(code),
  );
const optionalFactorSchema = z.union([factorSchema, z.literal("")]).optional();
export const credentialsSchema = z
  .object({
    password: passwordSchema,
    code: optionalFactorSchema,
  })
  .strict();
export const loginSchema = credentialsSchema.extend({ email: emailSchema });
export const tokenSchema = z
  .string()
  .length(43)
  .regex(/^[A-Za-z0-9_-]+$/);

const commonPasswords = new Set([
  "admin12345678",
  "administrator",
  "baseball12345",
  "changeme12345",
  "correcthorsebatterystaple",
  "dragon123456",
  "football1234",
  "iloveyou1234",
  "letmein12345",
  "monkey123456",
  "mypassword123",
  "password1234",
  "password12345",
  "password123456",
  "passwordpassword",
  "princess1234",
  "qwerty123456",
  "qwertyuiopasdf",
  "qwertyuiopasdfghjkl",
  "secret123456",
  "sunshine1234",
  "superman1234",
  "welcome12345",
  "welcome123456",
  "123456789012",
  "1234567890123456",
  "123456789123456789",
  "1234567890",
  "123123123123",
  "abcdefghijklmnopqrstuvwxyz",
]);

export function allowedPassword(password: string, email: string) {
  if (!newPasswordSchema.safeParse(password).success) return false;

  const normalized = password.normalize("NFKC").toLowerCase();
  const normalizedEmail = email.normalize("NFKC").toLowerCase();
  const emailLocalPart = normalizedEmail.split("@")[0];
  if (normalized.includes(normalizedEmail)) return false;
  if (emailLocalPart.length >= 4 && normalized.includes(emailLocalPart))
    return false;

  const trimmed = normalized.trim();
  return (
    !commonPasswords.has(trimmed) &&
    !/^(?:password|p@ssw[o0]rd|qwerty|admin|welcome|letmein)[\d\s!@#$%^&*_.-]+$/.test(
      trimmed,
    ) &&
    !/^(.{1,4})\1+$/u.test(trimmed)
  );
}

export type AuthTokenPurpose =
  "VERIFY_EMAIL" | "RESET_PASSWORD" | "CHANGE_EMAIL";

export function digestToken(token: string) {
  return createHash("sha256").update(token).digest("hex");
}

export function issueToken(purpose: AuthTokenPurpose, now = new Date()) {
  const token = randomBytes(32).toString("base64url");
  const ttlMinutes = purpose === "RESET_PASSWORD" ? 30 : 24 * 60;
  const expiresAt = new Date(now.getTime() + ttlMinutes * 60_000);
  return { token, tokenHash: digestToken(token), expiresAt };
}

export function tokenIsActive(expiresAt: Date, now = new Date()) {
  return expiresAt.getTime() > now.getTime();
}

export function lockoutAfterFailure(
  failedLogins: number,
  lockoutCount: number,
  now = new Date(),
) {
  if (failedLogins + 1 < 5) {
    return { failedLogins: failedLogins + 1, lockoutCount, lockedUntil: null };
  }

  const nextLockoutCount = Math.min(lockoutCount + 1, 5);
  const lockoutMinutes = 15 * 2 ** (nextLockoutCount - 1);
  return {
    failedLogins: 0,
    lockoutCount: nextLockoutCount,
    lockedUntil: new Date(now.getTime() + lockoutMinutes * 60_000),
  };
}

export function retryAfterSeconds(reset: number, now = Date.now()) {
  return Math.max(1, Math.ceil((reset - now) / 1000));
}
