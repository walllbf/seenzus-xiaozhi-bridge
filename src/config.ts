import { z } from "zod";

const schema = z.object({
  XIAOZHI_MCP_ENDPOINT: z.string().url().refine((value) => {
    const url = new URL(value);
    return url.protocol === "wss:"
      || (url.protocol === "ws:" && ["localhost", "127.0.0.1", "::1"].includes(url.hostname));
  }, "must use wss:// (ws:// is allowed only for loopback tests)"),
  SEENZUS_BASE_URL: z.string().url().refine((value) => {
    const url = new URL(value);
    return url.protocol === "https:"
      || (url.protocol === "http:" && ["localhost", "127.0.0.1", "::1"].includes(url.hostname));
  }, "must use https:// (http:// is allowed only for loopback tests)"),
  SEENZUS_CLIENT_ID: z.string().min(1).default("seenzus-xiaozhi-bridge"),
  SEENZUS_SCOPES: z.string().default("space:read device:control scheduled-task:write"),
  SEENZUS_CREDENTIAL_FILE: z.string().default("/data/seenzus-credentials.enc"),
  SEENZUS_CREDENTIAL_KEY: z.string().min(43),
  BRIDGE_CALL_TIMEOUT_MS: z.coerce.number().int().positive().default(20_000),
  BRIDGE_RECONNECT_MIN_MS: z.coerce.number().int().positive().default(1_000),
  BRIDGE_RECONNECT_MAX_MS: z.coerce.number().int().positive().default(30_000),
});

export type BridgeConfig = {
  xiaozhiEndpoint: string;
  seenzusBaseUrl: string;
  clientId: string;
  scopes: string[];
  credentialFile: string;
  credentialKey: Buffer;
  callTimeoutMs: number;
  reconnectMinMs: number;
  reconnectMaxMs: number;
};

export function loadConfig(env: NodeJS.ProcessEnv = process.env): BridgeConfig {
  const value = schema.parse(env);
  const key = Buffer.from(value.SEENZUS_CREDENTIAL_KEY, "base64url");
  if (key.length !== 32) throw new Error("SEENZUS_CREDENTIAL_KEY must encode exactly 32 bytes");
  return {
    xiaozhiEndpoint: value.XIAOZHI_MCP_ENDPOINT,
    seenzusBaseUrl: value.SEENZUS_BASE_URL,
    clientId: value.SEENZUS_CLIENT_ID,
    scopes: value.SEENZUS_SCOPES.split(/\s+/).filter(Boolean),
    credentialFile: value.SEENZUS_CREDENTIAL_FILE,
    credentialKey: key,
    callTimeoutMs: value.BRIDGE_CALL_TIMEOUT_MS,
    reconnectMinMs: value.BRIDGE_RECONNECT_MIN_MS,
    reconnectMaxMs: value.BRIDGE_RECONNECT_MAX_MS,
  };
}
