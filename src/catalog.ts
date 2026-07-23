export interface XiaozhiTool {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

export const SEENZUS_TOOLS: readonly XiaozhiTool[] = [
  {
    name: "list_spaces",
    description: "列出当前已授权 Seenzus 智慧空间中的房间。",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "list_devices",
    description: "发现可见设备、语义控制、动作、参数约束和最新能力版本。控制前应先调用此工具。",
    inputSchema: {
      type: "object",
      properties: {
        cursor: { type: "string" },
        limit: { type: "integer", minimum: 1, maximum: 100 },
      },
      additionalProperties: false,
    },
  },
  {
    name: "get_device_state",
    description: "读取一个已发现设备或控制项的安全实时状态。",
    inputSchema: {
      type: "object",
      properties: {
        deviceId: { type: "string" },
        controlId: { type: "string" },
      },
      additionalProperties: false,
    },
  },
  {
    name: "control_device",
    description: "立即执行一个明确的 Seenzus 语义控制；不会创建延迟任务，也不会猜测相似目标。",
    inputSchema: {
      type: "object",
      required: ["controlId", "capabilityVersion", "action"],
      properties: {
        controlId: { type: "string" },
        capabilityVersion: { type: "string" },
        action: { type: "string" },
        parameters: { type: "object", additionalProperties: true },
      },
      additionalProperties: false,
    },
  },
] as const;

export const SEENZUS_TOOL_NAMES = new Set(SEENZUS_TOOLS.map((tool) => tool.name));
