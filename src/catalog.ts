export interface XiaozhiTool {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

const page = {
  cursor: { type: "string" },
  limit: { type: "integer", minimum: 1, maximum: 100 },
};
const requestId = { type: "string", minLength: 8, maxLength: 200 };
const schedule = {
  oneOf: [
    { type: "object", required: ["kind", "at"], properties: { kind: { const: "at" }, at: { type: "string" } }, additionalProperties: false },
    { type: "object", required: ["kind", "everyMinutes"], properties: { kind: { const: "every" }, everyMinutes: { type: "integer", minimum: 1 } }, additionalProperties: false },
    { type: "object", required: ["kind", "time"], properties: { kind: { const: "calendar" }, time: { type: "string" }, daysOfWeek: { type: "array", items: { type: "integer", minimum: 0, maximum: 6 } } }, additionalProperties: false },
  ],
};
const mutableTaskFields = {
  intent: { type: "string" },
  schedule,
  timeZone: { type: "string", description: "IANA time zone, for example Asia/Shanghai" },
  skillIds: { type: "array", items: { type: "string" } },
  title: { type: ["string", "null"] },
  kind: { type: ["string", "null"], enum: ["control", "report", "news", "reminder", null] },
};

export const SEENZUS_TOOLS: readonly XiaozhiTool[] = [
  {
    name: "list_spaces",
    description: "列出当前已授权 Seenzus 智慧空间中的房间。",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "list_devices",
    description: "发现可见设备、语义控制、动作、参数约束和最新能力版本。控制前必须先调用此工具；翻页直到找到目标，不要猜相似名称。",
    inputSchema: { type: "object", properties: page, additionalProperties: false },
  },
  {
    name: "get_device_state",
    description: "读取一个已发现设备或控制项的安全实时状态。",
    inputSchema: {
      type: "object",
      properties: { deviceId: { type: "string" }, controlId: { type: "string" } },
      additionalProperties: false,
    },
  },
  {
    name: "control_device",
    description: "立即执行一个明确的 Seenzus 语义控制。必须使用 list_devices 刚返回的 controlId、capabilityVersion 和 action；有歧义或能力变化时重新发现，绝不扩大范围或猜测相似目标。",
    inputSchema: {
      type: "object",
      required: ["controlId", "capabilityVersion", "action"],
      properties: {
        controlId: { type: "string" }, capabilityVersion: { type: "string" },
        action: { type: "string" }, parameters: { type: "object", additionalProperties: true },
      },
      additionalProperties: false,
    },
  },
  {
    name: "query_operation_history",
    description: "查询当前授权范围内的设备控制、定时执行和智能体操作历史。",
    inputSchema: {
      type: "object",
      properties: {
        since: { type: "string" }, until: { type: "string" }, deviceId: { type: "string" },
        spaceId: { type: "string" },
        source: { enum: ["built_in_chat", "connected_agent", "direct", "scheduled", "seenzus", "external"] },
        ...page,
      },
      additionalProperties: false,
    },
  },
  {
    name: "list_scheduled_tasks",
    description: "列出当前用户在此智慧空间中的私有定时任务和最近运行摘要。",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "create_scheduled_task",
    description: "创建定时任务。日历任务应提供明确 IANA 时区；信息不足时让 Seenzus 返回澄清，不要猜地点。",
    inputSchema: {
      type: "object", required: ["intent"],
      properties: {
        requestId,
        ...mutableTaskFields,
        spaceId: { type: "string" },
      },
      additionalProperties: false,
    },
  },
  {
    name: "update_scheduled_task",
    description: "更新当前用户拥有的定时任务；只传需要修改的字段。",
    inputSchema: {
      type: "object", required: ["taskId"],
      properties: { requestId, taskId: { type: "string" }, ...mutableTaskFields }, additionalProperties: false,
    },
  },
  ...["pause", "resume", "run", "delete"].map((action) => ({
    name: `${action}_scheduled_task`,
    description: ({
      pause: "暂停当前用户拥有的定时任务。",
      resume: "恢复当前用户拥有的定时任务，并清除可恢复的暂停原因。",
      run: "立即运行当前用户拥有的定时任务；仍遵守防重叠规则。",
      delete: "删除当前用户拥有的定时任务定义。",
    } as Record<string, string>)[action]!,
    inputSchema: {
      type: "object", required: ["taskId"],
      properties: { requestId, taskId: { type: "string" } }, additionalProperties: false,
    },
  })),
] as const;

export const SEENZUS_TOOL_NAMES = new Set(SEENZUS_TOOLS.map((tool) => tool.name));
export const SEENZUS_WRITE_TOOL_NAMES = new Set([
  "control_device",
  "create_scheduled_task",
  "update_scheduled_task",
  "pause_scheduled_task",
  "resume_scheduled_task",
  "run_scheduled_task",
  "delete_scheduled_task",
]);
