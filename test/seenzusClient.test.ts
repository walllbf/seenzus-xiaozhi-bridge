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

  it("returns rate limits immediately and never schedules an expired write for later", async () => {
    const tokens = {
      accessToken: async () => "access",
      invalidateAccessToken: () => undefined,
    } as unknown as SeenzusTokenManager;
    const callTool = vi.fn(async () => ({
      isError: true,
      content: [{ type: "text", text: "Rate limited." }],
      structuredContent: {
        status: "failed",
        code: "rate_limited",
        data: { retryAfterSeconds: 12, executed: false },
        retryable: true,
      },
    }));
    const client = new SeenzusMcpClient({
      endpoint: "https://seenzus.test/mcp",
      tokens,
      timeoutMs: 100,
      createClient: async () => ({ callTool, close: async () => undefined }),
    });
    await expect(client.callTool("control_device", { requestId: "xz-stable" }))
      .resolves.toMatchObject({ structuredContent: { code: "rate_limited" } });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(callTool).toHaveBeenCalledTimes(1);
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
