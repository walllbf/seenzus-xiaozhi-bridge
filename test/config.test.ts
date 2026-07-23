import { describe, expect, it } from "vitest";
import { loadConfig } from "../src/config.js";

const key = Buffer.alloc(32, 7).toString("base64url");

describe("bridge configuration security", () => {
  it("requires encrypted persistence and TLS for non-loopback endpoints", () => {
    expect(() => loadConfig({
      XIAOZHI_MCP_ENDPOINT: "ws://api.xiaozhi.me/mcp/?token=secret",
      SEENZUS_BASE_URL: "https://seenzus.test",
      SEENZUS_CREDENTIAL_KEY: key,
    })).toThrow("must use wss");
    expect(() => loadConfig({
      XIAOZHI_MCP_ENDPOINT: "wss://api.xiaozhi.me/mcp/?token=secret",
      SEENZUS_BASE_URL: "http://seenzus.test",
      SEENZUS_CREDENTIAL_KEY: key,
    })).toThrow("must use https");
  });

  it("parses the official endpoint and minimum default scopes", () => {
    const config = loadConfig({
      XIAOZHI_MCP_ENDPOINT: "wss://api.xiaozhi.me/mcp/?token=secret",
      SEENZUS_BASE_URL: "https://seenzus.test",
      SEENZUS_CREDENTIAL_KEY: key,
    });
    expect(config.scopes).toEqual([
      "space:read",
      "device:control",
      "scheduled-task:write",
    ]);
    expect(config.credentialKey).toHaveLength(32);
  });
});
