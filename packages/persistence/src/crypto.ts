/**
 * Payload encryption (spec 9).
 *
 * AES-256-GCM, a fresh random nonce per encryption, and the tag verified before
 * anything is used. The key itself is held by the host: on Windows the Electron
 * main process wraps it with safeStorage, which is why this module takes a key
 * rather than managing one.
 */
import { createCipheriv, createDecipheriv, randomBytes, timingSafeEqual } from "node:crypto";

const ALGORITHM = "aes-256-gcm";
const KEY_BYTES = 32;
const NONCE_BYTES = 12;
const TAG_BYTES = 16;
/** Bumped if the payload format ever changes, so old payloads stay readable. */
const FORMAT_VERSION = 1;

export class CryptoError extends Error {}

export type PayloadKey = Buffer & { readonly __brand: "PayloadKey" };

export function generateKey(): PayloadKey {
  return randomBytes(KEY_BYTES) as unknown as PayloadKey;
}

export function keyFromBytes(bytes: Uint8Array): PayloadKey {
  if (bytes.length !== KEY_BYTES) {
    throw new CryptoError(`a payload key must be ${KEY_BYTES} bytes, got ${bytes.length}`);
  }
  return Buffer.from(bytes) as unknown as PayloadKey;
}

/**
 * Layout: version (1 byte) | nonce (12) | tag (16) | ciphertext.
 * `aad` binds the payload to where it is stored, so a payload cannot be moved
 * from one row to another and still decrypt.
 */
export function encryptPayload(key: PayloadKey, plaintext: Uint8Array, aad: string): Buffer {
  const nonce = randomBytes(NONCE_BYTES);
  const cipher = createCipheriv(ALGORITHM, key, nonce, { authTagLength: TAG_BYTES });
  cipher.setAAD(Buffer.from(aad, "utf8"));
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([Buffer.from([FORMAT_VERSION]), nonce, tag, ciphertext]);
}

export function decryptPayload(key: PayloadKey, payload: Uint8Array, aad: string): Buffer {
  const buf = Buffer.from(payload);
  if (buf.length < 1 + NONCE_BYTES + TAG_BYTES) {
    throw new CryptoError("payload is too short to be valid");
  }
  const version = buf[0];
  if (version !== FORMAT_VERSION) {
    throw new CryptoError(`unknown payload format version ${version}`);
  }
  const nonce = buf.subarray(1, 1 + NONCE_BYTES);
  const tag = buf.subarray(1 + NONCE_BYTES, 1 + NONCE_BYTES + TAG_BYTES);
  const ciphertext = buf.subarray(1 + NONCE_BYTES + TAG_BYTES);
  const decipher = createDecipheriv(ALGORITHM, key, nonce, { authTagLength: TAG_BYTES });
  decipher.setAAD(Buffer.from(aad, "utf8"));
  decipher.setAuthTag(tag);
  try {
    return Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  } catch (cause) {
    // Either the key is wrong, the aad does not match, or the payload was altered.
    throw new CryptoError("payload failed authentication and was not used", { cause });
  }
}

export function encryptJson(key: PayloadKey, value: unknown, aad: string): Buffer {
  return encryptPayload(key, Buffer.from(JSON.stringify(value), "utf8"), aad);
}

export function decryptJson<T>(key: PayloadKey, payload: Uint8Array, aad: string): T {
  return JSON.parse(decryptPayload(key, payload, aad).toString("utf8")) as T;
}

/** Constant-time comparison, for digests and similar. */
export function equalBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  return timingSafeEqual(Buffer.from(a), Buffer.from(b));
}
