import { createHash } from "node:crypto";
import WebSocket from "ws";
import {
  SEENZUS_TOOLS,
  SEENZUS_TOOL_NAMES,
  SEENZUS_WRITE_TOOL_NAMES,
} from "./catalog.js";
import type { SeenzusMcpClient, ToolCallResult } from "./seenzusClient.js";

type JsonRpcId = string | number;
type JsonRpcRequest = {
  jsonrpc: "2.0";
  id?: JsonRpcId;
  method: string;
  params?: Record<string, unknown>;
};

export class XiaozhiBridge {
  private stopping = false;
  private socket: WebSocket | null = null;

  constructor(private readonly deps: {
    endpoint: string;
    seenzus: Pick<SeenzusMcpClient, "callTool" | "close">;
    reconnectMinMs: number;
    reconnectMaxMs: number;
    createSocket?: (endpoint: string) => WebSocket;
    sleep?: (ms: number) => Promise<void>;
    random?: () => number;
    log?: (event: string, fields?: Record<string, unknown>) => void;
  }) {}

  async run(): Promise<void> {
    let backoff = this.deps.reconnectMinMs;
    while (!this.stopping) {
      try {
        await this.connectOnce();
        backoff = this.deps.reconnectMinMs;
      } catch (error) {
        if (this.stopping) break;
        this.deps.log?.("xiaozhi.connection_lost", {
          message: error instanceof Error ? error.message : "connection failed",
        });
      }
      if (this.stopping) break;
      const jitter = Math.floor((this.deps.random?.() ?? Math.random()) * Math.min(500, backoff));
      await (this.deps.sleep ?? sleep)(backoff + jitter);
      backoff = Math.min(backoff * 2, this.deps.reconnectMaxMs);
    }
  }

  async stop(): Promise<void> {
    this.stopping = true;
    this.socket?.close(1000, "bridge shutdown");
    await this.deps.seenzus.close();
  }

  private connectOnce(): Promise<void> {
    return new Promise((resolve, reject) => {
      const socket = this.deps.createSocket?.(this.deps.endpoint) ?? new WebSocket(this.deps.endpoint);
      this.socket = socket;
      let opened = false;
      socket.once("open", () => {
        opened = true;
        this.deps.log?.("xiaozhi.connected");
      });
      socket.on("message", (data) => {
        void this.handleMessage(socket, data.toString()).catch((error) => {
          this.deps.log?.("xiaozhi.request_failed", {
            message: error instanceof Error ? error.message : "request failed",
          });
        });
      });
      socket.once("error", (error) => {
        if (!opened) reject(new Error("Xiaozhi WebSocket connection failed", { cause: error }));
      });
      socket.once("close", (code) => {
        if (this.socket === socket) this.socket = null;
        if (this.stopping || code === 1000) resolve();
        else reject(new Error(`Xiaozhi WebSocket closed (${code})`));
      });
    });
  }

  private async handleMessage(socket: WebSocket, raw: string): Promise<void> {
    let request: JsonRpcRequest;
    try {
      request = JSON.parse(raw) as JsonRpcRequest;
    } catch {
      this.send(socket, { jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } });
      return;
    }
    if (request.jsonrpc !== "2.0" || typeof request.method !== "string") {
      this.send(socket, { jsonrpc: "2.0", id: request.id ?? null, error: { code: -32600, message: "Invalid Request" } });
      return;
    }
    if (request.id === undefined) return;
    try {
      const result = await this.dispatch(request);
      this.send(socket, { jsonrpc: "2.0", id: request.id, result });
    } catch (error) {
      this.send(socket, {
        jsonrpc: "2.0",
        id: request.id,
        error: {
          code: -32603,
          message: error instanceof Error && /timed out/i.test(error.message)
            ? "Upstream timeout"
            : "Upstream request failed",
        },
      });
    }
  }

  private async dispatch(request: JsonRpcRequest): Promise<Record<string, unknown>> {
    if (request.method === "initialize") {
      return {
        protocolVersion: "2024-11-05",
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: "seenzus-xiaozhi-bridge", version: "0.1.0" },
      };
    }
    if (request.method === "ping") return {};
    if (request.method === "tools/list") return { tools: SEENZUS_TOOLS };
    if (request.method !== "tools/call") throw new Error("method not found");
    const name = request.params?.name;
    const argumentsValue = request.params?.arguments;
    if (typeof name !== "string" || !SEENZUS_TOOL_NAMES.has(name)) {
      return toolError("Unknown Seenzus tool.");
    }
    const args = argumentsValue && typeof argumentsValue === "object" && !Array.isArray(argumentsValue)
      ? { ...(argumentsValue as Record<string, unknown>) }
      : {};
    if (SEENZUS_WRITE_TOOL_NAMES.has(name)) {
      delete args.requestId;
      args.requestId = stableRequestId(this.deps.endpoint, request.id!, name, args);
    }
    const result = await this.deps.seenzus.callTool(name, args);
    return normalizeToolResult(result);
  }

  private send(socket: WebSocket, value: unknown): void {
    if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(value));
  }
}

export function stableRequestId(
  endpoint: string,
  id: JsonRpcId,
  toolName: string,
  args: Record<string, unknown>,
): string {
  const endpointIdentity = createHash("sha256").update(endpoint).digest("hex").slice(0, 16);
  const digest = createHash("sha256")
    .update(`${endpointIdentity}\0${String(id)}\0${toolName}\0${canonicalJson(args)}`)
    .digest("hex");
  return `xz-${digest}`;
}

function normalizeToolResult(result: ToolCallResult): Record<string, unknown> {
  const content = Array.isArray(result.content) && result.content.length > 0
    ? result.content
    : [{ type: "text", text: result.isError ? "Seenzus request failed." : "Seenzus request completed." }];
  return {
    content,
    ...(result.structuredContent ? { structuredContent: result.structuredContent } : {}),
    ...(result.isError ? { isError: true } : {}),
  };
}

function toolError(text: string): Record<string, unknown> {
  return { content: [{ type: "text", text }], isError: true };
}

function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.entries(value as Record<string, unknown>)
      .filter(([, item]) => item !== undefined)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([key, item]) => `${JSON.stringify(key)}:${canonicalJson(item)}`)
      .join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
