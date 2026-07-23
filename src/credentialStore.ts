import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { chmod, mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname } from "node:path";

export type StoredCredential =
  | { refreshToken: string; scopes: string[]; revokedAt?: never }
  | { refreshToken?: never; scopes: string[]; revokedAt: string };

export interface CredentialStore {
  load(): Promise<StoredCredential | null>;
  save(value: StoredCredential): Promise<void>;
  clear(): Promise<void>;
}

export class EncryptedFileCredentialStore implements CredentialStore {
  constructor(private readonly path: string, private readonly key: Buffer) {
    if (key.length !== 32) throw new Error("credential key must be 32 bytes");
  }

  async load(): Promise<StoredCredential | null> {
    let envelope: { version: number; iv: string; tag: string; ciphertext: string };
    try {
      envelope = JSON.parse(await readFile(this.path, "utf8")) as typeof envelope;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
      throw new Error("credential store could not be read", { cause: error });
    }
    if (envelope.version !== 1) throw new Error("unsupported credential store version");
    try {
      const decipher = createDecipheriv("aes-256-gcm", this.key, Buffer.from(envelope.iv, "base64url"));
      decipher.setAuthTag(Buffer.from(envelope.tag, "base64url"));
      const plaintext = Buffer.concat([
        decipher.update(Buffer.from(envelope.ciphertext, "base64url")),
        decipher.final(),
      ]);
      const value = JSON.parse(plaintext.toString("utf8")) as StoredCredential;
      if (!Array.isArray(value.scopes)) throw new Error("invalid credential payload");
      if (!value.refreshToken && !value.revokedAt) throw new Error("invalid credential payload");
      return value;
    } catch (error) {
      throw new Error("credential store could not be decrypted", { cause: error });
    }
  }

  async save(value: StoredCredential): Promise<void> {
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", this.key, iv);
    const ciphertext = Buffer.concat([
      cipher.update(JSON.stringify(value), "utf8"),
      cipher.final(),
    ]);
    const envelope = JSON.stringify({
      version: 1,
      iv: iv.toString("base64url"),
      tag: cipher.getAuthTag().toString("base64url"),
      ciphertext: ciphertext.toString("base64url"),
    });
    await mkdir(dirname(this.path), { recursive: true, mode: 0o700 });
    const temporary = `${this.path}.${process.pid}.tmp`;
    await writeFile(temporary, envelope, { mode: 0o600 });
    await rename(temporary, this.path);
    await chmod(this.path, 0o600);
  }

  async clear(): Promise<void> {
    const { rm } = await import("node:fs/promises");
    await rm(this.path, { force: true });
  }
}
