import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { ConfigError } from "@core/error";

/**
 * AES-256-GCM for mailbox refresh tokens at rest. Format: `v1.<iv>.<tag>.<ciphertext>` (base64url). A wrong key,
 * a changed byte or an unknown version fails to decrypt (null), so the mailbox shows "connect again".
 */
export class TokenCipher {
  private readonly key: Buffer;

  constructor(keyBase64: string) {
    const key = Buffer.from(keyBase64, "base64");
    if (key.length !== 32)
      throw new ConfigError("TOKEN_ENCRYPTION_KEY must be 32 bytes, base64 (openssl rand -base64 32)");
    this.key = key;
  }

  encrypt(plain: string): string {
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", this.key, iv);
    const data = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
    return ["v1", iv, cipher.getAuthTag(), data]
      .map((p) => (typeof p === "string" ? p : p.toString("base64url")))
      .join(".");
  }

  decrypt(value: string): string | null {
    const [v, iv, tag, data] = value.split(".");
    if (v !== "v1" || !iv || !tag || !data) return null;
    try {
      const d = createDecipheriv("aes-256-gcm", this.key, Buffer.from(iv, "base64url"));
      d.setAuthTag(Buffer.from(tag, "base64url"));
      return Buffer.concat([d.update(Buffer.from(data, "base64url")), d.final()]).toString("utf8");
    } catch {
      return null;
    }
  }
}
