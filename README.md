# Agent Desk

一个本地优先的多智能体工作台：把一个任务自动拆成有依赖关系的子任务，并行派发给不同的 Agent（Claude Code / Hermes / Codex / mock），并通过 MCP Bridge 让外部 Agent 反向驱动工作台。

无云端后端、无数据库，状态以 JSON 文件保存在本地。

## 它能做什么

- **单 Agent 模式**：直接把任务交给选中的 Agent。
- **团队模式**：Coordinator 先把任务拆成带 `dependsOn` 的步骤，校验无环后建子任务，依赖完成的子任务自动从 blocked 转 queued 并启动。
- **并行调度**：用 `Promise.allSettled` 同时派发多个 Agent，每个 Agent 独立 `AbortController`，支持取消、重试、审核。
- **多 Provider**：同一个工作台接 Claude Code / Hermes / Codex，可自动读取 cc-switch 的现有配置；也支持 mock 用于离线验证。
- **双向 MCP**：内置 stdio MCP Server 暴露 14 个工具，外部 Agent 可以创建任务、查看快照、读写受管工作区文件。
- **凭据不落盘**：状态文件只保存 `secretConfigured: true`，不保存 API Key 明文。

## 架构

```text
Renderer (原生 HTML/CSS/JS)
    │ IPC (preload.js)
    ▼
Electron 主进程 main.js ── 本地 HTTP Bridge (127.0.0.1:17821, token 鉴权)
    │                            ▲
    ▼                            │ stdio JSON-RPC
Orchestrator (任务 DAG / 并行派发)   mcp-server.js
    │                            │
    ▼                            ▼
Providers (Claude / Hermes / Codex / mock)   外部 Agent (Claude Code / Hermes / ...)
```

详细设计见 [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)。

## 快速开始

需要 Node.js 18+ 与 npm。

```bash
npm install
npm start
```

数据目录默认在仓库下的 `data/`，可用环境变量改到任意位置：

| 变量 | 说明 | 默认值 |
| --- | --- | --- |
| `AGENT_DESK_HOME` | 数据根目录 | `<repo>/data` |
| `AGENT_DESK_DATA_DIR` | 同上，优先级低于 HOME | – |
| `AGENT_DESK_APP_DIR` | 应用目录，MCP 客户端据此找脚本 | `<repo>` |
| `AGENT_DESK_BRIDGE_PORT` | 本地 Bridge 端口 | `17821` |

Windows 用户也可以直接运行 `start.ps1`，它会在仓库目录下创建 `data/` 并启动。

## Provider 配置

应用会自动读取本机已有的客户端配置，无需把密钥填进本仓库：

- Claude Code：`~/.claude/settings.json`
- Hermes：`~/.hermes/config.yaml`
- Codex：`~/.codex/config.toml`
- cc-switch：`~/.cc-switch/settings.json`（用于识别当前 Provider）

如果本机没有这些配置，可在工作台的设置面板里手动新增 Provider，或先用 `mock` 类型体验完整流程。

## 接入 MCP

复制 `mcp-config.example.json`，把 `<REPO_ROOT>` 换成本仓库的绝对路径，再合并到你的 MCP 客户端配置中。例如：

```json
{
  "mcpServers": {
    "agent-desk": {
      "command": "node",
      "args": ["D:/path/to/agent-desk/mcp-server.js"],
      "env": {
        "AGENT_DESK_HOME": "D:/path/to/agent-desk/data",
        "AGENT_DESK_DATA_DIR": "D:/path/to/agent-desk/data",
        "AGENT_DESK_APP_DIR": "D:/path/to/agent-desk",
        "AGENT_DESK_BRIDGE_PORT": "17821"
      }
    }
  }
}
```

Bridge token 由应用启动时生成并写到数据目录，MCP Server 会读取它。不要把 `data/bridge-token` 提交或分享出去。

## 自检

`scripts/verify-workflows.js` 用 mock Provider 跑完整流程（建任务、拆解、依赖推进、审核），不需要真实 API Key：

```bash
node scripts/verify-workflows.js
```

## 安全说明

- Bridge 只监听 `127.0.0.1`，用单令牌鉴权，没有限流；不要把它暴露到局域网。
- Electron 窗口使用 `sandbox: false` 以支持本地文件工具，这是已知的取舍点。
- 工具调用依赖模型返回约定格式的 JSON，解析失败会进入风险队列，建议人工复核后再执行。
- `data/`、`outputs/`、`bridge-token` 均已加入 `.gitignore`。

## License

MIT，见 [LICENSE](LICENSE)。
