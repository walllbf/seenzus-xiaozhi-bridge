import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import WebSocket, { WebSocketServer } from "ws";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ToolCallResult } from "../src/seenzusClient.js";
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
    const callTool = vi.fn(async (
      _name: string,
      args: Record<string, unknown>,
    ): Promise<ToolCallResult> => ({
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
      "query_operation_history", "list_scheduled_tasks", "create_scheduled_task",
      "update_scheduled_task", "pause_scheduled_task", "resume_scheduled_task",
      "run_scheduled_task", "delete_scheduled_task",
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

    await request(socket, {
      jsonrpc: "2.0", id: "schedule-call-9", method: "tools/call",
      params: {
        name: "create_scheduled_task",
        arguments: {
          requestId: "untrusted-model-id",
          intent: "每天晚上八点打开阅读灯",
          schedule: { kind: "calendar", time: "20:00" },
          timeZone: "Asia/Shanghai",
        },
      },
    });
    expect(callTool.mock.calls[2]?.[0]).toBe("create_scheduled_task");
    expect(callTool.mock.calls[2]?.[1]).toMatchObject({
      intent: "每天晚上八点打开阅读灯",
      schedule: { kind: "calendar", time: "20:00" },
      timeZone: "Asia/Shanghai",
      requestId: expect.stringMatching(/^xz-[a-f0-9]{64}$/),
    });
    expect(callTool.mock.calls[2]?.[1].requestId).not.toBe("untrusted-model-id");

    callTool.mockResolvedValueOnce({
      content: [{ type: "text", text: "The capability changed. Discover devices again." }],
      structuredContent: { status: "failed", code: "capability_changed", retryable: false },
      isError: true,
    });
    const changed = await request(socket, {
      jsonrpc: "2.0", id: "changed-10", method: "tools/call",
      params: {
        name: "control_device",
        arguments: { controlId: "ctrl-public", capabilityVersion: "stale", action: "turn_on" },
      },
    });
    expect(changed.result).toMatchObject({
      isError: true,
      structuredContent: { code: "capability_changed" },
    });

    await bridge.stop();
    await running;
  });

  it("reuses the write request ID when the cloud retries after a committed response is lost", async () => {
    const cloud = await endpoint();
    let releaseFirst!: () => void;
    const gate = new Promise<void>((resolve) => { releaseFirst = resolve; });
    const receipts = new Map<string, Record<string, unknown>>();
    let sideEffects = 0;
    const callTool = vi.fn(async (_name: string, args: Record<string, unknown>) => {
      const id = String(args.requestId);
      let receipt = receipts.get(id);
      if (!receipt) {
        sideEffects += 1;
        receipt = { status: "succeeded", data: { executed: true, requestId: id } };
        receipts.set(id, receipt);
        await gate;
      }
      return { content: [{ type: "text", text: "done" }], structuredContent: receipt };
    });
    const bridge = new XiaozhiBridge({
      endpoint: cloud.url,
      seenzus: { callTool, close: async () => undefined },
      reconnectMinMs: 1,
      reconnectMaxMs: 2,
      sleep: async () => undefined,
      random: () => 0,
    });
    const running = bridge.run();
    const first = await cloud.next();
    const invocation = {
      jsonrpc: "2.0", id: "durable-cloud-call-1", method: "tools/call",
      params: {
        name: "control_device",
        arguments: { controlId: "ctrl-a", capabilityVersion: "scv1-a", action: "turn_on" },
      },
    };
    first.send(JSON.stringify(invocation));
    await vi.waitFor(() => expect(callTool).toHaveBeenCalledTimes(1));
    first.close(1012, "response lost");
    releaseFirst();
    const second = await cloud.next();
    const replay = await request(second, invocation);
    expect(replay.result.structuredContent).toMatchObject({ status: "succeeded", data: { executed: true } });
    expect(callTool.mock.calls[1]?.[1].requestId).toBe(callTool.mock.calls[0]?.[1].requestId);
    expect(sideEffects).toBe(1);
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
    expect(listed.result.tools).toHaveLength(12);
    expect(logs.join(" ")).not.toContain("token=secret");
    await bridge.stop();
    await running;
  });
});
