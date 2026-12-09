import assert from "node:assert/strict";
import test from "node:test";
import {
  decryptTotp,
  encryptTotp,
  matchingTotpStep,
} from "../src/lib/auth-crypto";

test("TOTP ciphertext decrypts only for the account it was created for", () => {
  const key = Buffer.alloc(32, 9);
  const secret = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ";
  const ciphertext = encryptTotp(secret, "account-one", key);
  assert.equal(decryptTotp(ciphertext, "account-one", key), secret);
  assert.throws(() => decryptTotp(ciphertext, "account-two", key));
});

test("TOTP accepts an adjacent step and rejects the same code outside the allowed window", () => {
  const secret = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ";
  const sixDigitCodeAt59Seconds = "287082";
  assert.equal(matchingTotpStep(secret, sixDigitCodeAt59Seconds, 59_000), 1);
  assert.equal(matchingTotpStep(secret, sixDigitCodeAt59Seconds, 60_000), 1);
  assert.equal(matchingTotpStep(secret, sixDigitCodeAt59Seconds, 90_000), null);
});
