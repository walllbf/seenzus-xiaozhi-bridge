#!/usr/bin/env node
import { loadConfig } from "./config.js";
import { EncryptedFileCredentialStore } from "./credentialStore.js";
import { SeenzusTokenManager } from "./oauth.js";
import { SeenzusMcpClient } from "./seenzusClient.js";
import { XiaozhiBridge } from "./xiaozhiBridge.js";

async function main(): Promise<void> {
  const config = loadConfig();
  const store = new EncryptedFileCredentialStore(config.credentialFile, config.credentialKey);
  const tokens = new SeenzusTokenManager({
    baseUrl: config.seenzusBaseUrl,
    clientId: config.clientId,
    scopes: config.scopes,
    store,
    onPairing: ({ userCode, verificationUriComplete, expiresIn }) => {
      process.stderr.write(
        `Approve Seenzus pairing within ${expiresIn}s: ${userCode}\n${verificationUriComplete}\n`,
      );
    },
  });
  const seenzus = new SeenzusMcpClient({
    endpoint: new URL("/mcp", config.seenzusBaseUrl).toString(),
    tokens,
    timeoutMs: config.callTimeoutMs,
  });
  const bridge = new XiaozhiBridge({
    endpoint: config.xiaozhiEndpoint,
    seenzus,
    reconnectMinMs: config.reconnectMinMs,
    reconnectMaxMs: config.reconnectMaxMs,
    log: (event, fields = {}) => {
      process.stderr.write(`${JSON.stringify({ level: "info", event, ...fields })}\n`);
    },
  });
  const shutdown = () => { void bridge.stop(); };
  process.once("SIGINT", shutdown);
  process.once("SIGTERM", shutdown);
  await bridge.run();
}

main().catch((error) => {
  const message = error instanceof Error ? error.message : "bridge failed";
  process.stderr.write(`${JSON.stringify({ level: "error", event: "bridge.fatal", message })}\n`);
  process.exitCode = 1;
});
