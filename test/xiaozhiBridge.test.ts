import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import WebSocket, { WebSocketServer } from "ws";
import { afterEach, describe, expect, it, vi } from "vitest";
import { XiaozhiBridge } from "../src/xiaozhiBridge.js";

const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => {
  while (cleanups.length) await cleanups.pop()?.();
});

async function endpoint() {
  const server = createServer();
  const wss = new WebSocketServer({ server });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = (server.address() as AddressInfo).port;
  const connections: WebSocket[] = [];
  const waiters: Array<(socket: WebSocket) => void> = [];
  wss.on("connection", (socket) => {
    const waiter = waiters.shift();
    if (waiter) waiter(socket);
    else connections.push(socket);
  });
  const next = () => connections.shift() ?? new Promise<WebSocket>((resolve) => waiters.push(resolve));
  cleanups.push(async () => {
    connections.forEach((socket) => socket.close());
    await new Promise<void>((resolve) => wss.close(() => resolve()));
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });
  return { url: `ws://127.0.0.1:${port}/mcp/?token=secret`, next };
}

function request(socket: WebSocket, value: Record<string, unknown>): Promise<Record<string, any>> {
  return new Promise((resolve) => {
    const id = value.id;
    const onMessage = (data: WebSocket.RawData) => {
      const message = JSON.parse(data.toString()) as Record<string, any>;
      if (message.id !== id) return;
      socket.off("message", onMessage);
      resolve(message);
    };
    socket.on("message", onMessage);
    socket.send(JSON.stringify(value));
  });
}

describe("xiaozhi-compatible WebSocket MCP endpoint", () => {
  it("serves initialize/catalog and preserves semantic control inputs and typed results", async () => {
    const cloud = await endpoint();
    const callTool = vi.fn(async (_name: string, args: Record<string, unknown>) => ({
      content: [{ type: "text", text: "The device control completed successfully." }],
      structuredContent: { status: "succeeded", data: { action: args.action } },
    }));
    const bridge = new XiaozhiBridge({
      endpoint: cloud.url,
      seenzus: { callTool, close: async () => undefined },
      reconnectMinMs: 1,
      reconnectMaxMs: 2,
      sleep: async () => undefined,
      random: () => 0,
    });
    const running = bridge.run();
    const socket = await cloud.next();

    const initialized = await request(socket, { jsonrpc: "2.0", id: 1, method: "initialize", params: {} });
    expect(initialized.result.serverInfo.name).toBe("seenzus-xiaozhi-bridge");
    const listed = await request(socket, { jsonrpc: "2.0", id: 2, method: "tools/list", params: {} });
    expect(listed.result.tools.map((tool: { name: string }) => tool.name)).toEqual([
      "list_spaces", "list_devices", "get_device_state", "control_device",
    ]);

    const invocation = {
      jsonrpc: "2.0",
      id: "cloud-call-7",
      method: "tools/call",
      params: {
        name: "control_device",
        arguments: {
          controlId: "ctrl-public",
          capabilityVersion: "scv1-current",
          action: "set_brightness",
          parameters: { brightness: 42 },
        },
      },
    };
    const first = await request(socket, invocation);
    const second = await request(socket, invocation);
    expect(first.result).toEqual(second.result);
    expect(first.result).toMatchObject({
      content: [{ type: "text", text: "The device control completed successfully." }],
      structuredContent: { status: "succeeded", data: { action: "set_brightness" } },
    });
    const firstArgs = callTool.mock.calls[0]?.[1];
    const secondArgs = callTool.mock.calls[1]?.[1];
    expect(firstArgs).toMatchObject({
      capabilityVersion: "scv1-current",
      action: "set_brightness",
      parameters: { brightness: 42 },
    });
    expect(firstArgs?.requestId).toMatch(/^xz-[a-f0-9]{64}$/);
    expect(secondArgs?.requestId).toBe(firstArgs?.requestId);

    await bridge.stop();
    await running;
  });

  it("reconnects and converts timeout failures without exposing endpoint tokens", async () => {
    const cloud = await endpoint();
    const logs: string[] = [];
    const bridge = new XiaozhiBridge({
      endpoint: cloud.url,
      seenzus: {
        callTool: async () => { throw new Error("Seenzus tool call timed out"); },
        close: async () => undefined,
      },
      reconnectMinMs: 1,
      reconnectMaxMs: 2,
      sleep: async () => undefined,
      random: () => 0,
      log: (event, fields) => logs.push(JSON.stringify({ event, fields })),
    });
    const running = bridge.run();
    const first = await cloud.next();
    const failed = await request(first, {
      jsonrpc: "2.0", id: 1, method: "tools/call",
      params: { name: "list_devices", arguments: {} },
    });
    expect(failed.error.message).toBe("Upstream timeout");
    first.close(1012, "restart");
    const second = await cloud.next();
    const listed = await request(second, { jsonrpc: "2.0", id: 2, method: "tools/list", params: {} });
    expect(listed.result.tools).toHaveLength(4);
    expect(logs.join(" ")).not.toContain("token=secret");
    await bridge.stop();
    await running;
  });
});
