import { describe, expect, it, vi } from "vitest";
import type { SeenzusTokenManager } from "../src/oauth.js";
import { SeenzusMcpClient } from "../src/seenzusClient.js";

describe("Seenzus Streamable HTTP client boundary", () => {
  it("refreshes once after a 401 and retries the same typed call", async () => {
    const accessToken = vi.fn()
      .mockResolvedValueOnce("access-old")
      .mockResolvedValueOnce("access-new");
    const invalidateAccessToken = vi.fn();
    const tokens = { accessToken, invalidateAccessToken } as unknown as SeenzusTokenManager;
    const oldCall = vi.fn(async () => { throw new Error("HTTP 401 invalid_token"); });
    const newCall = vi.fn(async () => ({
      content: [{ type: "text", text: "Found devices." }],
      structuredContent: { status: "succeeded", data: { devices: [] } },
    }));
    const close = vi.fn(async () => undefined);
    const client = new SeenzusMcpClient({
      endpoint: "https://seenzus.test/mcp",
      tokens,
      timeoutMs: 100,
      createClient: vi.fn(async (token) => ({
        callTool: token === "access-old" ? oldCall : newCall,
        close,
      })),
    });
    await expect(client.callTool("list_devices", { limit: 10 })).resolves.toMatchObject({
      structuredContent: { status: "succeeded" },
    });
    expect(invalidateAccessToken).toHaveBeenCalledOnce();
    expect(oldCall).toHaveBeenCalledWith({ name: "list_devices", arguments: { limit: 10 } });
    expect(newCall).toHaveBeenCalledWith({ name: "list_devices", arguments: { limit: 10 } });
  });

  it("bounds an unresponsive upstream call", async () => {
    const tokens = {
      accessToken: async () => "access",
      invalidateAccessToken: () => undefined,
    } as unknown as SeenzusTokenManager;
    const client = new SeenzusMcpClient({
      endpoint: "https://seenzus.test/mcp",
      tokens,
      timeoutMs: 5,
      createClient: async () => ({
        callTool: () => new Promise(() => undefined),
        close: async () => undefined,
      }),
    });
    await expect(client.callTool("list_spaces", {})).rejects.toThrow("timed out");
  });
});
