#!/usr/bin/env node
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { SEENZUS_TOOLS } from "../dist/src/catalog.js";

const root = resolve(process.argv[2] ?? "upstream-seenzus");
const source = await readFile(resolve(root, "server/mcp/mcpHttp.ts"), "utf8");
const missing = SEENZUS_TOOLS
  .map((tool) => tool.name)
  .filter((name) => !source.includes(`"${name}"`));
if (missing.length > 0) {
  throw new Error(`Seenzus MCP is missing bridge tools: ${missing.join(", ")}`);
}
for (const scope of ["space:read", "device:control", "scheduled-task:write"]) {
  if (!source.includes(`"${scope}"`)) throw new Error(`Seenzus MCP is missing scope: ${scope}`);
}
if (!source.includes("capabilityVersion") || !source.includes("requestId")) {
  throw new Error("Seenzus MCP no longer exposes versioned idempotent write inputs");
}
process.stdout.write(`Seenzus contract OK (${SEENZUS_TOOLS.length} tools)\n`);
