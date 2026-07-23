import { describe, expect, it } from "vitest";
import {
  SEENZUS_TOOLS,
  SEENZUS_WRITE_TOOL_NAMES,
} from "../src/catalog.js";

const expected = [
  "list_spaces",
  "list_devices",
  "get_device_state",
  "control_device",
  "query_operation_history",
  "list_scheduled_tasks",
  "create_scheduled_task",
  "update_scheduled_task",
  "pause_scheduled_task",
  "resume_scheduled_task",
  "run_scheduled_task",
  "delete_scheduled_task",
];

describe("Seenzus/Xiaozhi static tool contract", () => {
  it("publishes the complete production M1 catalog without domain execution details", () => {
    expect(SEENZUS_TOOLS.map((tool) => tool.name)).toEqual(expected);
    const serialized = JSON.stringify(SEENZUS_TOOLS);
    expect(serialized).not.toMatch(/home assistant|entity_id|mqtt|service_data|access_token/i);
  });

  it("marks every immediate write for bridge-owned stable request IDs", () => {
    expect([...SEENZUS_WRITE_TOOL_NAMES].sort()).toEqual([
      "control_device",
      "create_scheduled_task",
      "delete_scheduled_task",
      "pause_scheduled_task",
      "resume_scheduled_task",
      "run_scheduled_task",
      "update_scheduled_task",
    ]);
    const control = SEENZUS_TOOLS.find((tool) => tool.name === "control_device")!;
    expect(control.description).toContain("绝不");
    expect(control.inputSchema).toMatchObject({
      required: ["controlId", "capabilityVersion", "action"],
    });
  });
});
