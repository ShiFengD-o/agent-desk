const fs = require("fs");
const http = require("http");
const os = require("os");
const path = require("path");

const port = Number(process.env.AGENT_DESK_BRIDGE_PORT || 17821);
const dataHome = process.env.AGENT_DESK_HOME || process.env.AGENT_DESK_DATA_DIR || os.homedir();
const tokenPath = path.join(dataHome, "agent-desk", "bridge-token");

function getToken() {
  try {
    return fs.readFileSync(tokenPath, "utf8").trim();
  } catch {
    return "";
  }
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitForToken(timeoutMs = 30000) {
  const startedAt = Date.now();
  while (Date.now() - startedAt < timeoutMs) {
    const token = getToken();
    if (token) {
      return token;
    }
    await sleep(250);
  }
  return "";
}

function callBridge(route, body = {}, token) {
  return new Promise((resolve, reject) => {
    if (!token) {
      reject(new Error(`Agent Desk bridge token not found: ${tokenPath}`));
      return;
    }
    const request = http.request(
      {
        method: "POST",
        hostname: "127.0.0.1",
        port,
        path: route,
        headers: {
          "content-type": "application/json",
          "x-agent-desk-token": token
        }
      },
      (response) => {
        let data = "";
        response.setEncoding("utf8");
        response.on("data", (chunk) => (data += chunk));
        response.on("end", () => {
          try {
            const parsed = JSON.parse(data || "{}");
            if (!parsed.ok) {
              reject(new Error(parsed.error || `Bridge returned HTTP ${response.statusCode}`));
              return;
            }
            resolve(parsed);
          } catch (error) {
            reject(new Error(`Invalid bridge response: ${error.message}`));
          }
        });
      }
    );
    request.on("error", reject);
    request.write(JSON.stringify(body));
    request.end();
  });
}

const tools = [
  {
    name: "agent_desk_create_task",
    description: "Send a task to the local multi-agent workbench.",
    inputSchema: {
      type: "object",
      properties: { title: { type: "string" }, prompt: { type: "string" }, agentIds: { type: "array", items: { type: "string" } } },
      required: ["prompt"]
    },
    route: "/tasks/create"
  },
  {
    name: "agent_desk_plan_task",
    description: "Ask the local workbench coordinator to decompose a task into dependent subtasks.",
    inputSchema: {
      type: "object",
      properties: { title: { type: "string" }, prompt: { type: "string" } },
      required: ["prompt"]
    },
    route: "/tasks/plan"
  },
  {
    name: "agent_desk_create_batch",
    description: "Create multiple tasks at once in the local workbench.",
    inputSchema: {
      type: "object",
      properties: {
        workspaceId: { type: "string" },
        items: {
          type: "array",
          items: {
            type: "object",
            properties: {
              title: { type: "string" },
              prompt: { type: "string" },
              agentIds: { type: "array", items: { type: "string" } }
            },
            required: ["prompt"]
          }
        }
      },
      required: ["items"]
    },
    route: "/tasks/create-batch"
  },
  {
    name: "agent_desk_snapshot",
    description: "Read current workspaces, tasks, agents, and integration status.",
    inputSchema: { type: "object", properties: {} },
    route: "/snapshot"
  },
  {
    name: "agent_desk_request_review",
    description: "Send a completed task to the reviewer agent.",
    inputSchema: {
      type: "object",
      properties: {
        taskId: { type: "string" },
        title: { type: "string" },
        prompt: { type: "string" },
        agentId: { type: "string" }
      },
      required: ["taskId"]
    },
    route: "/tasks/request-review"
  },
  {
    name: "agent_desk_approve_task",
    description: "Mark a reviewed task as approved.",
    inputSchema: {
      type: "object",
      properties: {
        taskId: { type: "string" }
      },
      required: ["taskId"]
    },
    route: "/tasks/approve"
  },
  {
    name: "agent_desk_cancel_task",
    description: "Cancel a task and its child tasks.",
    inputSchema: { type: "object", properties: { taskId: { type: "string" } }, required: ["taskId"] },
    route: "/tasks/cancel"
  },
  {
    name: "agent_desk_create_workspace",
    description: "Create a workspace in the local Agent Desk app.",
    inputSchema: { type: "object", properties: { name: { type: "string" } } },
    route: "/workspaces/create"
  },
  {
    name: "agent_desk_sync_providers",
    description: "Refresh cc-switch backed provider bindings.",
    inputSchema: { type: "object", properties: {} },
    route: "/providers/sync"
  },
  {
    name: "agent_desk_update_agent",
    description: "Update a local agent definition.",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string" },
        updates: { type: "object" }
      },
      required: ["id", "updates"]
    },
    route: "/agents/update"
  },
  {
    name: "agent_desk_update_settings",
    description: "Update local workbench settings.",
    inputSchema: {
      type: "object",
      properties: { settings: { type: "object" } },
      required: ["settings"]
    },
    route: "/settings/update"
  },
  {
    name: "agent_desk_list_files",
    description: "List files inside the managed Agent Desk workspace.",
    inputSchema: { type: "object", properties: { path: { type: "string" } } },
    route: "/files/list"
  },
  {
    name: "agent_desk_read_file",
    description: "Read a UTF-8 file inside the managed Agent Desk workspace.",
    inputSchema: { type: "object", properties: { path: { type: "string" } }, required: ["path"] },
    route: "/files/read"
  },
  {
    name: "agent_desk_write_file",
    description: "Write a UTF-8 file inside the managed Agent Desk workspace.",
    inputSchema: { type: "object", properties: { path: { type: "string" }, content: { type: "string" } }, required: ["path", "content"] },
    route: "/files/write"
  }
];

function writeMessage(message) {
  process.stdout.write(`${JSON.stringify(message)}\n`);
}

async function handleMessage(message) {
  if (message.method === "notifications/initialized") {
    return;
  }
  if (message.method === "ping") {
    writeMessage({ jsonrpc: "2.0", id: message.id, result: {} });
    return;
  }
  if (message.method === "initialize") {
    writeMessage({
      jsonrpc: "2.0",
      id: message.id,
      result: {
        protocolVersion: message.params?.protocolVersion || "2024-11-05",
        capabilities: { tools: {} },
        serverInfo: { name: "agent-desk-bridge", version: "0.1.0" }
      }
    });
    return;
  }
  if (message.method === "tools/list") {
    writeMessage({ jsonrpc: "2.0", id: message.id, result: { tools: tools.map(({ route, ...tool }) => tool) } });
    return;
  }
  if (message.method === "tools/call") {
    const tool = tools.find((item) => item.name === message.params?.name);
    if (!tool) {
      writeMessage({ jsonrpc: "2.0", id: message.id, error: { code: -32602, message: "Unknown tool." } });
      return;
    }
    try {
      const token = getToken() || (await waitForToken());
      const result = await callBridge(tool.route, message.params?.arguments || {}, token);
      writeMessage({
        jsonrpc: "2.0",
        id: message.id,
        result: { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] }
      });
    } catch (error) {
      writeMessage({ jsonrpc: "2.0", id: message.id, result: { isError: true, content: [{ type: "text", text: error.message }] } });
    }
    return;
  }
  if (message.id !== undefined) {
    writeMessage({ jsonrpc: "2.0", id: message.id, error: { code: -32601, message: `Unsupported method: ${message.method}` } });
  }
}

let buffer = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (chunk) => {
  buffer += chunk;
  let newlineIndex = buffer.indexOf("\n");
  while (newlineIndex >= 0) {
    const line = buffer.slice(0, newlineIndex).trim();
    buffer = buffer.slice(newlineIndex + 1);
    if (line) {
      try {
        handleMessage(JSON.parse(line)).catch((error) => process.stderr.write(`${error.stack || error.message}\n`));
      } catch (error) {
        process.stderr.write(`${error.stack || error.message}\n`);
      }
    }
    newlineIndex = buffer.indexOf("\n");
  }
});
