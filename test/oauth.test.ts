import { describe, expect, it, vi } from "vitest";
import type { CredentialStore, StoredCredential } from "../src/credentialStore.js";
import { SeenzusTokenManager } from "../src/oauth.js";

class MemoryStore implements CredentialStore {
  value: StoredCredential | null = null;
  async load() { return this.value; }
  async save(value: StoredCredential) { this.value = value; }
  async clear() { this.value = null; }
}

const response = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: { "content-type": "application/json" },
});

describe("Seenzus RFC 8628 and refresh rotation", () => {
  it("pairs, persists the rotating refresh credential, and refreshes after restart", async () => {
    const store = new MemoryStore();
    const prompt = vi.fn();
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(response({
        device_code: "device-code",
        user_code: "BCDF-GHJK",
        verification_uri: "https://seenzus.test/mcp/device",
        verification_uri_complete: "https://seenzus.test/mcp/device?user_code=BCDF-GHJK",
        expires_in: 600,
        interval: 1,
      }))
      .mockResolvedValueOnce(response({ error: "authorization_pending" }, 400))
      .mockResolvedValueOnce(response({
        access_token: "access-1", refresh_token: "refresh-1", expires_in: 900,
        scope: "space:read device:control",
      }))
      .mockResolvedValueOnce(response({
        access_token: "access-2", refresh_token: "refresh-2", expires_in: 900,
        scope: "space:read device:control",
      }));
    const create = () => new SeenzusTokenManager({
      baseUrl: "https://seenzus.test",
      clientId: "seenzus-xiaozhi-bridge",
      scopes: ["space:read", "device:control"],
      store,
      onPairing: prompt,
      fetch: fetchMock,
      sleep: async () => undefined,
    });
    await expect(create().accessToken()).resolves.toBe("access-1");
    expect(prompt).toHaveBeenCalledWith(expect.objectContaining({ userCode: "BCDF-GHJK" }));
    expect(store.value?.refreshToken).toBe("refresh-1");

    await expect(create().accessToken()).resolves.toBe("access-2");
    expect(store.value?.refreshToken).toBe("refresh-2");
    const refreshBody = fetchMock.mock.calls[3]?.[1]?.body as URLSearchParams;
    expect(refreshBody.get("refresh_token")).toBe("refresh-1");
  });

  it("persists a revocation tombstone and blocks calls until an operator re-pairs", async () => {
    const store = new MemoryStore();
    store.value = { refreshToken: "refresh-revoked", scopes: ["space:read"] };
    const fetchMock = vi.fn(async () => response({ error: "invalid_grant" }, 400));
    const create = () => new SeenzusTokenManager({
      baseUrl: "https://seenzus.test",
      clientId: "seenzus-xiaozhi-bridge",
      scopes: ["space:read"],
      store,
      onPairing: () => undefined,
      fetch: fetchMock,
    });
    await expect(create().accessToken()).rejects.toThrow("authorization was revoked");
    expect(store.value).toMatchObject({ revokedAt: expect.any(String), scopes: ["space:read"] });
    await expect(create().accessToken()).rejects.toThrow("authorization was revoked");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("surfaces scope rejection without storing credentials", async () => {
    const store = new MemoryStore();
    const manager = new SeenzusTokenManager({
      baseUrl: "https://seenzus.test",
      clientId: "seenzus-xiaozhi-bridge",
      scopes: ["device:control"],
      store,
      onPairing: () => undefined,
      fetch: vi.fn(async () => response({ error: "invalid_scope" }, 400)),
    });
    await expect(manager.accessToken()).rejects.toThrow("OAuth request failed");
    expect(store.value).toBeNull();
  });
});
