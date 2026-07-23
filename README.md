# Seenzus–小智桥接服务

一个独立部署的常驻服务，主动连接小智官方云 `xiaozhi.me` 为某个智能体生成的 WebSocket MCP 端点，并把静态 Seenzus 工具调用转发到 Seenzus Streamable HTTP MCP Server。

## M1 能力

- 响应小智端点发起的 `initialize`、`tools/list`、`tools/call`。
- 静态发布空间、设备发现、状态、版本化控制、操作历史，以及定时任务列表/创建/更新/暂停/恢复/立即运行/删除工具。
- 使用 RFC 8628 Device Authorization 与 Seenzus 配对；不在桥接服务中信任或选择账号。
- 轮换 refresh token，只在内存保留 access token；refresh token 使用 AES-256-GCM 加密并以 `0600` 原子落盘。
- 原样保留语义参数、能力版本、结构化结果和文本兜底；为控制及全部定时任务写入生成稳定 `requestId`。
- WebSocket 断线指数退避重连；Seenzus 401 时刷新凭据并重建 Streamable HTTP 会话。

桥接服务不包含设备映射、定时任务规则、Home Assistant 执行逻辑或账号选择信任。这些规则只存在于 Seenzus MCP Server。

## 配置和运行

要求 Node.js 22+。

```bash
cp .env.example .env
# 填入小智控制台为目标智能体生成的完整 MCP endpoint、Seenzus 地址和随机加密密钥
npm ci
npm run build
npm start
```

首次启动会在 stderr 显示 Seenzus user code 与验证地址。住户必须登录 Seenzus，检查 scope、选择智慧空间和确认模式后批准。批准后凭据保存到 `SEENZUS_CREDENTIAL_FILE`，服务重启会用 refresh token 恢复连接。

容器部署：

```bash
docker compose up -d --build
docker compose logs -f bridge
```

Compose 默认使用只读根文件系统、非 root 用户、移除 Linux capabilities，并只给 `/data` 持久卷写权限。生产环境应由 secret manager 注入 `.env` 中的 endpoint 和加密密钥。

完整的官方控制台配置、配对、诊断、回滚和 BOX-3 冒烟清单见 [`docs/operations.md`](docs/operations.md)。

## 安全边界

- 不要把 `XIAOZHI_MCP_ENDPOINT` 提交到 Git；URL 的 query token 相当于凭据。
- 服务日志不会输出 endpoint、OAuth token、工具参数或工具结果。
- `SEENZUS_CREDENTIAL_KEY` 必须是独立生成的 32-byte base64url 密钥，不能与 endpoint token 共用。
- 撤销 Connected Agent 后 Seenzus 会拒绝 access/refresh 凭据；需删除本地加密文件并重新配对才能恢复。
- 控制超时不会在桥接层排队。Seenzus 的稳定 `requestId` 和服务端幂等回执负责安全重试。

## 开发验证

```bash
npm run check
npm test
npm run build
```

测试替身覆盖小智兼容的 initialize、tools/list、tools/call、重连、超时、RFC 8628、refresh 轮换、scope 拒绝、类型化控制结果和加密重启恢复。

## 明确不做

- 不修改或派生 ESP32-S3-BOX-3 固件。
- 不自建小智后端。
- 不声称能从官方工具端点获取完整对话记录；工具流量不是经过验证的完整会话历史。
- 本仓库不实现定时任务业务规则或 Home Assistant 专用控制；它只转发静态工具协议，治理仍由 Seenzus 决定。
