const path = require("path");

function quotePowerShell(value) {
  return `'${String(value).replace(/'/g, "''")}'`;
}

function buildMcpBridgeInfo({ app, store, port = 17821 }) {
  const paths = store.paths(app);
  const baseDir =
    process.env.AGENT_DESK_HOME ||
    process.env.AGENT_DESK_DATA_DIR ||
    process.env.AGENT_DESK_APP_DIR ||
    path.join(app.getAppPath(), "data");
  const appDir = process.env.AGENT_DESK_APP_DIR || app.getAppPath();
  const serverScript = path.join(appDir, "mcp-server.js");
  const env = {
    AGENT_DESK_HOME: baseDir,
    AGENT_DESK_DATA_DIR: baseDir,
    AGENT_DESK_APP_DIR: appDir,
    AGENT_DESK_BRIDGE_PORT: String(port)
  };

  const config = {
    command: "node",
    args: [serverScript],
    env
  };

  const mcpJson = JSON.stringify({ mcpServers: { "agent-desk": config } }, null, 2);
  const claudeAddCommand = `claude mcp add agent-desk --scope user --env AGENT_DESK_HOME=${quotePowerShell(baseDir)} --env AGENT_DESK_BRIDGE_PORT=${port} -- node ${quotePowerShell(serverScript)}`;

  return {
    bridgePort: port,
    bridgeUrl: `http://127.0.0.1:${port}`,
    dataDir: paths.dataDir,
    workspaceDir: paths.workspaceDir,
    tokenPath: path.join(paths.dataDir, "bridge-token"),
    serverScript,
    config,
    mcpJson,
    claudeAddCommand,
    projectMcpJson: mcpJson,
    chatgptNote: "ChatGPT 不能直接连接本地 MCP；需要 Remote MCP 或 Secure MCP Tunnel。"
  };
}

module.exports = {
  buildMcpBridgeInfo
};
