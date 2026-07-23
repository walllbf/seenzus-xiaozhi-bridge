import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import express from "express";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { z } from "zod";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { SeenzusTokenManager } from "../src/oauth.js";
import { SeenzusMcpClient } from "../src/seenzusClient.js";

let server: Server | undefined;
afterEach(async () => {
  if (server) await new Promise<void>((resolve) => server!.close(() => resolve()));
  server = undefined;
});

describe("real Streamable HTTP MCP compatibility", () => {
  it("initializes with OAuth and preserves a versioned semantic control result", async () => {
    const control = vi.fn(async (args: Record<string, unknown>) => ({
      content: [{ type: "text" as const, text: "The device control completed successfully." }],
      structuredContent: {
        status: "succeeded", code: "control_executed", message: "completed",
        data: { requestId: args.requestId, controlId: args.controlId, action: args.action, executed: true },
        retryable: false,
      },
    }));
    const app = express();
    app.use(express.json());
    app.post("/mcp", async (req, res) => {
      if (req.get("authorization") !== "Bearer access-contract") {
        res.status(401).json({ error: "invalid_token" });
        return;
      }
      const mcp = new McpServer({ name: "seenzus-contract", version: "1.0.0" });
      mcp.registerTool("control_device", {
        inputSchema: {
          requestId: z.string(), controlId: z.string(), capabilityVersion: z.string(),
          action: z.string(), parameters: z.record(z.string(), z.unknown()).optional(),
        },
        outputSchema: {
          status: z.string(), code: z.string(), message: z.string(),
          data: z.record(z.string(), z.unknown()), retryable: z.boolean(),
        },
      }, control);
      const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
      await mcp.connect(transport);
      await transport.handleRequest(req, res, req.body);
      res.on("close", () => { void transport.close(); void mcp.close(); });
    });
    server = createServer(app);
    await new Promise<void>((resolve) => server!.listen(0, "127.0.0.1", resolve));
    const port = (server.address() as AddressInfo).port;
    const tokens = {
      accessToken: async () => "access-contract",
      invalidateAccessToken: () => undefined,
    } as unknown as SeenzusTokenManager;
    const client = new SeenzusMcpClient({
      endpoint: `http://127.0.0.1:${port}/mcp`,
      tokens,
      timeoutMs: 1_000,
    });
    const result = await client.callTool("control_device", {
      requestId: "xz-stable-contract",
      controlId: "ctrl-public",
      capabilityVersion: "scv1-current",
      action: "set_brightness",
      parameters: { brightness: 42 },
    });
    expect(result).toMatchObject({
      structuredContent: {
        status: "succeeded",
        data: { requestId: "xz-stable-contract", action: "set_brightness", executed: true },
      },
    });
    expect(control).toHaveBeenCalledWith(expect.objectContaining({
      capabilityVersion: "scv1-current",
      parameters: { brightness: 42 },
    }), expect.anything());
    await client.close();
  });
});
