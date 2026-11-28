# 架构说明

## 任务模型

根任务可以被拆成子任务，每个子任务包含：

- `key`：稳定标识
- `title`：标题
- `prompt`：派发给 Agent 的指令
- `agentRole`：`coordinator` / `researcher` / `executor` / `critic`
- `dependsOn`：前置任务的 key 列表

`buildTaskPlan()` 先让 coordinator 用 JSON 返回 `steps`，经 `normalizePlanSteps()` 规范化、`hasPlanCycle()` 环检测后创建 DAG。模型拆解失败时回退到固定的三阶段计划：Research → Execute → Review。

## 调度

`runTask()` 用 `Promise.allSettled` 并行执行选中的 Agent，单个 Agent 的取消通过 `AbortController` 实现。子任务完成时 `flushBlockedTasks()` 把依赖已满足的 blocked 任务转为 queued 并启动。

Provider 路由有三种模式：

- `broadcast`：广播给所有选中 Agent
- `coordinator-first`：先交给 coordinator，再由它决定
- `per-agent`：按角色分别绑定不同 Provider

默认角色绑定：coordinator → Codex，researcher → Hermes，executor → Claude，critic → Claude。

## Provider 发现

`src/core/cc-switch.js` 读取本机 Claude / Hermes / Codex / cc-switch 的配置文件，提取 base URL、模型和密钥。密钥只在内存中用于请求，`publicConfig()` 会把 `apiKey` 替换成 `secretConfigured` 布尔值后再写入状态文件。

## MCP Bridge

`mcp-server.js` 是 stdio JSON-RPC Server，暴露 14 个工具（创建任务、规划任务、取快照、读写受管工作区文件等）。它从数据目录读 `bridge-token`，通过 `x-agent-desk-token` 头调用本机的 `127.0.0.1:17821` HTTP Bridge。应用启动时生成 token 并写盘。

工具执行经 `createToolGateway()`，用 `clampWorkspacePath()` 把路径限制在受管工作区内。

## 状态与并发

状态是单个 JSON 文件（`data/agent-desk/state.json`），多窗口通过 `app:snapshot` 广播同步。当前没有文件锁，多进程同时写有覆盖风险，这是已知限制。

## 已知取舍

- Electron `webPreferences.sandbox: false`
- Bridge 单令牌鉴权、无限流
- 工具调用依赖模型的自由格式 JSON，偶发解析失败会进入风险队列
- 无流式输出、无自动重试
- 强依赖 cc-switch 配置格式，该文件结构变化会导致发现失败
