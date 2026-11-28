const fs = require("fs");
const http = require("http");
const { app, BrowserWindow, dialog, ipcMain, shell } = require("electron");
const path = require("path");
const { randomUUID } = require("crypto");
const { Orchestrator } = require("./src/core/orchestrator");
const { createStore } = require("./src/core/storage");
const { buildMcpBridgeInfo } = require("./src/core/mcp-bridge");

const appHomeRoot = process.env.AGENT_DESK_APP_DIR || __dirname;
const configuredHome = process.env.AGENT_DESK_HOME || process.env.AGENT_DESK_DATA_DIR || path.join(appHomeRoot, "data");
app.setPath("userData", path.join(configuredHome, "electron-user-data"));

const store = createStore();
const orchestrator = new Orchestrator({ store, app });
const windows = new Map();
let bridgeServer = null;
let bridgeToken = "";
const bridgePort = Number(process.env.AGENT_DESK_BRIDGE_PORT || 17821);

function sendJson(response, statusCode, payload) {
  response.writeHead(statusCode, { "content-type": "application/json; charset=utf-8" });
  response.end(JSON.stringify(payload));
}

function readRequestBody(request) {
  return new Promise((resolve, reject) => {
    let body = "";
    request.setEncoding("utf8");
    request.on("data", (chunk) => {
      body += chunk;
      if (body.length > 2_000_000) {
        reject(new Error("Request body too large."));
        request.destroy();
      }
    });
    request.on("end", () => {
      try {
        resolve(body ? JSON.parse(body) : {});
      } catch (error) {
        reject(new Error(`Invalid JSON body: ${error.message}`));
      }
    });
    request.on("error", reject);
  });
}

function isBridgeAuthorized(request) {
  return bridgeToken && request.headers["x-agent-desk-token"] === bridgeToken;
}

async function handleBridgeRequest(request, response) {
  if (!isBridgeAuthorized(request)) {
    sendJson(response, 401, { ok: false, error: "Unauthorized." });
    return;
  }
  try {
    const url = new URL(request.url, "http://127.0.0.1");
    if (request.method === "GET" && url.pathname === "/health") {
      sendJson(response, 200, { ok: true, service: "agent-desk", time: new Date().toISOString() });
      return;
    }
    if (request.method !== "POST") {
      sendJson(response, 405, { ok: false, error: "Method not allowed." });
      return;
    }

    const payload = await readRequestBody(request);
    if (url.pathname === "/workspaces/create") {
      sendJson(response, 200, { ok: true, workspace: orchestrator.createWorkspace(payload.name) });
      syncAllWindows();
      return;
    }
    if (url.pathname === "/agents/update") {
      sendJson(response, 200, { ok: true, agent: orchestrator.updateAgent(payload) });
      syncAllWindows();
      return;
    }
    if (url.pathname === "/settings/update") {
      const nextSettings = payload && typeof payload.settings === "object" ? payload.settings : payload;
      sendJson(response, 200, { ok: true, settings: orchestrator.updateSettings(nextSettings) });
      syncAllWindows();
      return;
    }
    if (url.pathname === "/providers/sync") {
      sendJson(response, 200, { ok: true, integration: orchestrator.syncCcSwitchProviders() });
      syncAllWindows();
      return;
    }
    if (url.pathname === "/snapshot") {
      sendJson(response, 200, { ok: true, snapshot: orchestrator.getSnapshot() });
      return;
    }
    if (url.pathname === "/tasks/create") {
      sendJson(response, 200, { ok: true, task: await orchestrator.createTask(payload) });
      syncAllWindows();
      return;
    }
    if (url.pathname === "/tasks/create-batch") {
      sendJson(response, 200, { ok: true, tasks: await orchestrator.createTasks(payload) });
      syncAllWindows();
      return;
    }
    if (url.pathname === "/tasks/plan") {
      sendJson(response, 200, { ok: true, task: await orchestrator.createPlannedTask(payload) });
      syncAllWindows();
      return;
    }
    if (url.pathname === "/tasks/request-review") {
      sendJson(response, 200, { ok: true, task: await orchestrator.requestReview(payload) });
      syncAllWindows();
      return;
    }
    if (url.pathname === "/tasks/approve") {
      sendJson(response, 200, { ok: true, task: orchestrator.approveTask(payload.taskId) });
      syncAllWindows();
      return;
    }
    if (url.pathname === "/tasks/cancel") {
      sendJson(response, 200, { ok: true, task: orchestrator.cancelTask(payload.taskId) });
      syncAllWindows();
      return;
    }
    if (url.pathname === "/files/list") {
      sendJson(response, 200, { ok: true, files: orchestrator.listWorkspaceFiles(payload.path || ".") });
      return;
    }
    if (url.pathname === "/files/read") {
      sendJson(response, 200, { ok: true, content: orchestrator.readWorkspaceFile(payload.path) });
      return;
    }
    if (url.pathname === "/files/write") {
      sendJson(response, 200, { ok: true, result: orchestrator.writeWorkspaceFile(payload.path, payload.content) });
      return;
    }
    sendJson(response, 404, { ok: false, error: "Unknown bridge route." });
  } catch (error) {
    sendJson(response, 400, { ok: false, error: error.message });
  }
}

function startBridgeServer() {
  const paths = store.paths(app);
  bridgeToken = process.env.AGENT_DESK_BRIDGE_TOKEN || randomUUID();
  fs.writeFileSync(path.join(paths.dataDir, "bridge-token"), bridgeToken, "utf8");
  bridgeServer = http.createServer((request, response) => {
    handleBridgeRequest(request, response).catch((error) => sendJson(response, 500, { ok: false, error: error.message }));
  });
  bridgeServer.listen(bridgePort, "127.0.0.1");
}

function broadcast(event, payload) {
  for (const window of windows.values()) {
    if (!window.isDestroyed()) {
      window.webContents.send(event, payload);
    }
  }
}

function createWindow() {
  const window = new BrowserWindow({
    width: 1600,
    height: 980,
    backgroundColor: "#07111b",
    titleBarStyle: "hiddenInset",
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false
    }
  });

  const id = String(Date.now()) + Math.random().toString(16).slice(2);
  windows.set(id, window);
  window.on("closed", () => windows.delete(id));

  window.loadFile(path.join(__dirname, "renderer", "index.html"));
  return window;
}

function syncAllWindows() {
  const snapshot = orchestrator.getSnapshot();
  broadcast("app:snapshot", snapshot);
}

app.whenReady().then(() => {
  orchestrator.onStateChange(syncAllWindows);
  orchestrator.bootstrap();
  startBridgeServer();
  createWindow();

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") {
    app.quit();
  }
});

app.on("before-quit", () => {
  if (bridgeServer) {
    bridgeServer.close();
    bridgeServer = null;
  }
});

ipcMain.handle("app:getSnapshot", () => orchestrator.getSnapshot());
ipcMain.handle("app:getBridgeInfo", () => buildMcpBridgeInfo({ app, store, port: bridgePort }));
ipcMain.handle("app:createWorkspace", (_, payload) => {
  const result = orchestrator.createWorkspace(payload?.name);
  syncAllWindows();
  return result;
});
ipcMain.handle("app:createTask", async (_, payload) => {
  const result = await orchestrator.createTask(payload || {});
  syncAllWindows();
  return result;
});
ipcMain.handle("app:updateTask", (_, payload) => {
  const result = orchestrator.updateTask(payload?.taskId, payload?.updates || {});
  syncAllWindows();
  return result;
});
ipcMain.handle("app:createTasks", async (_, payload) => {
  const result = await orchestrator.createTasks(payload || {});
  syncAllWindows();
  return result;
});
ipcMain.handle("app:createPlannedTask", async (_, payload) => {
  const result = await orchestrator.createPlannedTask(payload || {});
  syncAllWindows();
  return result;
});
ipcMain.handle("app:requestReview", async (_, payload) => {
  const result = await orchestrator.requestReview(payload || {});
  syncAllWindows();
  return result;
});
ipcMain.handle("app:approveTask", (_, taskId) => {
  const result = orchestrator.approveTask(taskId);
  syncAllWindows();
  return result;
});
ipcMain.handle("app:cancelTask", (_, taskId) => {
  const result = orchestrator.cancelTask(taskId);
  syncAllWindows();
  return result;
});
ipcMain.handle("app:retryTask", async (_, taskId) => {
  const result = await orchestrator.retryTask(taskId);
  syncAllWindows();
  return result;
});
ipcMain.handle("app:updateAgent", (_, payload) => {
  const result = orchestrator.updateAgent(payload || {});
  syncAllWindows();
  return result;
});
ipcMain.handle("app:updateSettings", (_, payload) => {
  const result = orchestrator.updateSettings(payload || {});
  syncAllWindows();
  return result;
});
ipcMain.handle("app:syncProviders", () => {
  const result = orchestrator.syncCcSwitchProviders();
  syncAllWindows();
  return result;
});
ipcMain.handle("app:listWorkspaceFiles", (_, relativePath) => orchestrator.listWorkspaceFiles(relativePath));
ipcMain.handle("app:readWorkspaceFile", (_, relativePath) => orchestrator.readWorkspaceFile(relativePath));
ipcMain.handle("app:writeWorkspaceFile", (_, payload) => orchestrator.writeWorkspaceFile(payload?.path, payload?.content));
ipcMain.handle("app:addTemplate", (_, payload) => {
  const result = orchestrator.addTemplate(payload || {});
  syncAllWindows();
  return result;
});
ipcMain.handle("app:deleteTemplate", (_, templateId) => {
  const result = orchestrator.deleteTemplate(templateId);
  syncAllWindows();
  return result;
});
ipcMain.handle("app:exportState", async () => {
  const { canceled, filePath } = await dialog.showSaveDialog({
    title: "导出工作台状态",
    defaultPath: "agent-desk-state.json",
    filters: [{ name: "JSON", extensions: ["json"] }]
  });
  if (canceled || !filePath) {
    return { canceled: true };
  }
  fs.writeFileSync(filePath, JSON.stringify(orchestrator.exportState(), null, 2), "utf8");
  return { canceled: false, filePath };
});
ipcMain.handle("app:importState", async () => {
  const { canceled, filePaths } = await dialog.showOpenDialog({
    title: "导入工作台状态",
    properties: ["openFile"],
    filters: [{ name: "JSON", extensions: ["json"] }]
  });
  if (canceled || !filePaths?.length) {
    return { canceled: true };
  }
  const raw = fs.readFileSync(filePaths[0], "utf8");
  const parsed = JSON.parse(raw);
  orchestrator.importState(parsed);
  syncAllWindows();
  return { canceled: false, filePath: filePaths[0] };
});
ipcMain.handle("app:newWindow", () => {
  createWindow();
  return true;
});
ipcMain.handle("app:openExternal", async (_, url) => {
  if (typeof url === "string" && /^https?:\/\//i.test(url)) {
    await shell.openExternal(url);
    return true;
  }
  return false;
});
