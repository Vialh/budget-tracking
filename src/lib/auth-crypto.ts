import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { authenticator } from "otplib";

function totpAssociatedData(userId: string) {
  return Buffer.from(`budgetly:totp:v1:${userId}`, "utf8");
}

export function encryptTotp(secret: string, userId: string, key: Buffer) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(totpAssociatedData(userId));
  const encrypted = Buffer.concat([
    cipher.update(secret, "utf8"),
    cipher.final(),
  ]);
  return [iv, cipher.getAuthTag(), encrypted]
    .map((value) => value.toString("base64url"))
    .join(".");
}

export function decryptTotp(value: string, userId: string, key: Buffer) {
  const [iv, tag, encrypted] = value
    .split(".")
    .map((part) => Buffer.from(part, "base64url"));
  if (iv?.length !== 12 || tag?.length !== 16 || !encrypted?.length) {
    throw new Error("Invalid TOTP ciphertext.");
  }
  const decipher = createDecipheriv("aes-256-gcm", key, iv, {
    authTagLength: 16,
  });
  decipher.setAAD(totpAssociatedData(userId));
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(encrypted), decipher.final()]).toString(
    "utf8",
  );
}

export function matchingTotpStep(
  secret: string,
  code: string,
  now = Date.now(),
) {
  if (!/^\d{6}$/.test(code)) return null;
  const verifier = authenticator.clone({ epoch: now, step: 30, window: 1 });
  const delta = verifier.checkDelta(code, secret);
  return delta === null ? null : Math.floor(now / 30_000) + delta;
}
