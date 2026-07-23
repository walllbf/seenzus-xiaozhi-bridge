# 小智 M1 运维与 BOX-3 验收手册

## 1. 官方控制台配置

1. 登录 `xiaozhi.me`，打开目标智能体的 MCP 配置。
2. 为该智能体生成专用 MCP endpoint。每个桥接实例只使用一个 endpoint。
3. 把完整 `wss://api.xiaozhi.me/mcp/?token=...` 写入 secret manager，再注入 `XIAOZHI_MCP_ENDPOINT`。
4. 不要把 endpoint 粘到 Issue、截图、Dockerfile、Compose 或日志。怀疑泄漏时立即在官方控制台轮换。
5. 不修改 ESP32-S3-BOX-3 固件；设备继续运行现有官方兼容固件并连接同一智能体。

## 2. Seenzus 配对

1. 生成独立加密密钥：`openssl rand -base64 32 | tr '+/' '-_' | tr -d '='`。
2. 配置 `SEENZUS_BASE_URL`、`SEENZUS_CREDENTIAL_KEY` 和持久 `/data` 卷。
3. 首次启动桥接服务。日志只会显示短期 user code 和 Seenzus 验证地址。
4. 住户登录 Seenzus，核对客户端、智慧空间、scope 和确认模式后批准。
5. 确认批准的 scope 包含 `space:read`、`device:control`、`scheduled-task:write`；旧版只读/控制配对必须由住户撤销后重新配对，桥接不能自行扩权。
6. 确认 `/data/seenzus-credentials.enc` 已生成。它只含 AES-256-GCM 密文，不含小智 endpoint。
7. 重启容器，确认无需再次批准即可通过轮换 refresh token 恢复。

撤销 Connected Agent 后，桥接服务会把本地记录标记为 revoked 并停止调用。确认需要重新安装后，停止容器、删除 `/data/seenzus-credentials.enc`，再启动并重新配对。不要自动清除撤销墓碑。

## 3. 部署与升级

```bash
cp .env.example .env
# 通过 secret manager 填写三个敏感配置
# XIAOZHI_MCP_ENDPOINT / SEENZUS_CREDENTIAL_KEY / 持久卷访问权限
docker compose build --pull
docker compose up -d
docker compose logs --tail=100 bridge
```

健康信号：

- 出现 `xiaozhi.connected`；
- 没有持续增长的 `xiaozhi.connection_lost`；
- user code 只在首次配对或管理员明确删除凭据后出现；
- 日志中不得出现 `token=`、`access_token`、`refresh_token`、设备参数或结果正文。

升级前备份加密凭据文件和对应密钥。二者必须一起保留；只有文件没有密钥无法恢复。

## 4. 故障诊断

| 现象 | 检查 | 处理 |
|---|---|---|
| 持续断线 | DNS、出口 443、系统时间、官方 endpoint 是否轮换 | 修复网络或更新 secret，桥接会指数退避重连 |
| Seenzus 调用 401 | Connected Agent 是否撤销、refresh 是否过期 | 撤销时按人工重新配对流程；不要循环重试写操作 |
| `capability_changed` | 设备目录已变化 | 重新调用 `list_devices`，使用最新 controlId/version/action |
| `rate_limited` | 结构化结果中的重试秒数 | 读取可稍后重试；设备写入不得排队补发 |
| 工具调用超时 | Seenzus/网络状态和操作历史 | 用相同小智调用重试，让稳定 requestId 命中服务端回执；不要生成第二个写入 |
| 定时任务未运行 | `list_scheduled_tasks` 的 status/pauseReason/lastRunSummary | 若为 `connected_agent_revoked`，由任务所有者在 Seenzus 手动恢复 |
| 找不到或名称相似 | `list_spaces`/`list_devices` 分页结果 | 要求住户澄清；禁止桥接层做模糊设备映射 |

## 5. 回滚

1. 保留当前加密凭据卷，不要把它复制到日志或镜像。
2. 回滚到上一个已知镜像 digest：`docker compose up -d --no-build`（部署系统中指定旧 digest）。
3. 验证只运行一个桥接实例，避免同一官方 endpoint 同时建立多个长期连接。
4. 执行下面的只读冒烟，再执行一次明确控制。
5. 若回滚由凭据/endpoint 泄漏触发，先在双方撤销和轮换，再重新配对，不能复用旧卷。

## 6. ESP32-S3-BOX-3 冒烟清单

在安静环境中使用清晰中文，逐项记录时间和 Seenzus 操作历史：

- [ ] “有哪些房间？”返回授权范围内地点，不出现其他账号数据。
- [ ] “客厅有哪些可以控制的设备？”能发现设备及能力。
- [ ] 对唯一目标说“把阅读灯亮度调到百分之四十”，只执行一个版本匹配的语义控制。
- [ ] 准备两个相似灯名后说“打开灯”，系统要求澄清，不扩大到整个房间或猜一个目标。
- [ ] “刚才有哪些设备操作？”能读到来源清晰的历史。
- [ ] “每天晚上八点打开阅读灯”，在地点/时区明确时创建一个任务；重复同一次云调用不创建第二个。
- [ ] 列出、暂停、恢复、立即运行和删除该测试任务，运行历史保持可读。
- [ ] 控制前改变设备能力，旧版本调用返回 `capability_changed`，重新发现后才执行。
- [ ] 人为断网后恢复，桥接自动重连；已提交写入不重复。
- [ ] 撤销 Connected Agent，后续调用被阻止，其创建的活动任务变为 `connected_agent_revoked`；任务所有者可手动恢复。

## 7. 边界声明

官方小智工具 endpoint 只提供 MCP 工具请求，**不提供经过验证的完整会话接入**。不得用工具调用次数、参数或结果拼装、推断或伪造完整会话记录。

M1 不包含 Pipecat、`voice_confirmation`、MCP elicitation、BOX-3 自定义界面、派生固件或自建小智后端。
