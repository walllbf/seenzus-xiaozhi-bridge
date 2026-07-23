import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type { SeenzusTokenManager } from "./oauth.js";

export interface ToolCallResult {
  content?: Array<{ type: string; text?: string; [key: string]: unknown }>;
  structuredContent?: Record<string, unknown>;
  isError?: boolean;
  [key: string]: unknown;
}

interface ConnectedClient {
  callTool(input: { name: string; arguments?: Record<string, unknown> }): Promise<ToolCallResult>;
  close(): Promise<void>;
}

export class SeenzusMcpClient {
  private current: { token: string; client: ConnectedClient } | null = null;

  constructor(private readonly deps: {
    endpoint: string;
    tokens: SeenzusTokenManager;
    timeoutMs: number;
    createClient?: (token: string) => Promise<ConnectedClient>;
  }) {}

  async callTool(name: string, args: Record<string, unknown>): Promise<ToolCallResult> {
    try {
      return await this.call(name, args);
    } catch (error) {
      if (!isAuthorizationError(error)) throw error;
      this.deps.tokens.invalidateAccessToken();
      await this.close();
      return this.call(name, args);
    }
  }

  async close(): Promise<void> {
    const current = this.current;
    this.current = null;
    await current?.client.close().catch(() => undefined);
  }

  private async call(name: string, args: Record<string, unknown>): Promise<ToolCallResult> {
    const client = await this.client();
    return withTimeout(
      client.callTool({ name, arguments: args }),
      this.deps.timeoutMs,
      `Seenzus tool call ${name} timed out`,
    );
  }

  private async client(): Promise<ConnectedClient> {
    const token = await this.deps.tokens.accessToken();
    if (this.current?.token === token) return this.current.client;
    await this.close();
    const client = this.deps.createClient
      ? await this.deps.createClient(token)
      : await createSdkClient(this.deps.endpoint, token);
    this.current = { token, client };
    return client;
  }
}

async function createSdkClient(endpoint: string, token: string): Promise<ConnectedClient> {
  const client = new Client({ name: "seenzus-xiaozhi-bridge", version: "0.1.0" });
  const transport = new StreamableHTTPClientTransport(new URL(endpoint), {
    requestInit: { headers: { authorization: `Bearer ${token}` } },
  });
  await client.connect(transport);
  return {
    callTool: (input) => client.callTool(input) as Promise<ToolCallResult>,
    close: () => client.close(),
  };
}

function isAuthorizationError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return /\b401\b|unauthori[sz]ed|invalid_token/i.test(message);
}

async function withTimeout<T>(promise: Promise<T>, timeoutMs: number, message: string): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(message)), timeoutMs);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}
