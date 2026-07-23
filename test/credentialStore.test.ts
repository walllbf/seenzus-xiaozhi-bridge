import { randomBytes } from "node:crypto";
import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { EncryptedFileCredentialStore } from "../src/credentialStore.js";

const paths: string[] = [];
afterEach(async () => Promise.all(paths.splice(0).map((path) => rm(path, { recursive: true, force: true }))));

describe("encrypted credential persistence", () => {
  it("atomically persists only encrypted refresh credentials with owner-only permissions", async () => {
    const dir = await mkdtemp(join(tmpdir(), "seenzus-xz-"));
    paths.push(dir);
    const path = join(dir, "credentials.enc");
    const store = new EncryptedFileCredentialStore(path, randomBytes(32));
    await store.save({ refreshToken: "szr_super-secret", scopes: ["space:read"] });
    const raw = await readFile(path, "utf8");
    expect(raw).not.toContain("szr_super-secret");
    if (process.platform !== "win32") {
      expect((await stat(path)).mode & 0o777).toBe(0o600);
    }
    await expect(store.load()).resolves.toEqual({
      refreshToken: "szr_super-secret",
      scopes: ["space:read"],
    });
  });

  it("fails closed with the wrong encryption key", async () => {
    const dir = await mkdtemp(join(tmpdir(), "seenzus-xz-"));
    paths.push(dir);
    const path = join(dir, "credentials.enc");
    await new EncryptedFileCredentialStore(path, randomBytes(32))
      .save({ refreshToken: "szr_secret", scopes: [] });
    await expect(new EncryptedFileCredentialStore(path, randomBytes(32)).load())
      .rejects.toThrow("could not be decrypted");
  });
});
