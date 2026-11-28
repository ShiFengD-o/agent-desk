const assert = require("assert/strict");
const fs = require("fs");
const path = require("path");

const repoRoot = path.resolve(__dirname, "..");
const { Orchestrator } = require(path.join(repoRoot, "src", "core", "orchestrator"));
const { createStore } = require(path.join(repoRoot, "src", "core", "storage"));
const { buildMcpBridgeInfo } = require(path.join(repoRoot, "src", "core", "mcp-bridge"));

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitFor(predicate, label, timeoutMs = 12000) {
  const startedAt = Date.now();
  while (Date.now() - startedAt < timeoutMs) {
    const value = await predicate();
    if (value) {
      return value;
    }
    await sleep(50);
  }
  throw new Error(`Timed out while waiting for ${label}.`);
}

async function waitForTerminalTask(orchestrator, taskId, timeoutMs = 12000) {
  return waitFor(() => {
    const task = orchestrator.getTask(taskId);
    return task && ["completed", "failed", "cancelled"].includes(task.status) ? task : null;
  }, `task ${taskId} to finish`, timeoutMs);
}

function createFakeApp(runtimeHome) {
  return {
    getPath(name) {
      if (name === "userData") {
        return runtimeHome;
      }
      throw new Error(`Unsupported app path request: ${name}`);
    },
    getAppPath() {
      return repoRoot;
    },
    whenReady() {
      return Promise.resolve();
    }
  };
}

function verifyRendererContract() {
  const html = fs.readFileSync(path.join(repoRoot, "renderer", "index.html"), "utf8");
  const css = fs.readFileSync(path.join(repoRoot, "renderer", "styles.css"), "utf8");
  const js = fs.readFileSync(path.join(repoRoot, "renderer", "app.js"), "utf8");
  const requiredIds = [
    "statusBar",
    "workspaceList",
    "agentPickers",
    "boardShell",
    "queueColumn",
    "runningColumn",
    "reviewColumn",
    "doneColumn",
    "riskColumn",
    "queueCount",
    "runningCount",
    "reviewCount",
    "doneCount",
    "riskCount",
    "taskDetail",
    "messageList",
    "settingsPanel",
    "templatesPanel",
    "fileBrowser",
    "taskTitle",
    "taskPrompt",
    "batchPrompt",
    "singleModeBtn",
    "teamModeBtn",
    "createTaskBtn",
    "planTaskBtn",
    "batchTaskBtn",
    "saveTemplateBtn",
    "refreshBtn",
    "newWorkspaceBtn",
    "newWindowBtn",
    "exportStateBtn",
    "importStateBtn",
    "historyBtn",
    "historyModal",
    "closeHistoryBtn",
    "settingsFab",
    "settingsModal",
    "closeSettingsBtn",
    "historySearchInput",
    "historyWorkspaceSelect",
    "historySortSelect",
    "historyList",
    "historyTaskMeta",
    "historyTaskTitle",
    "historyTaskPrompt",
    "historySaveBtn",
    "historyLoadBtn",
    "historyDispatchBtn",
    "statusFocusModal",
    "closeStatusFocusBtn",
    "statusFocusTitle",
    "statusFocusMeta",
    "statusFocusCount",
    "statusFocusList"
  ];

  requiredIds.forEach((id) => {
    assert.ok(html.includes(`id="${id}"`), `renderer/index.html is missing #${id}`);
  });
  assert.ok(html.includes("风动的工作台"), "renderer/index.html should use the new product name");
  assert.ok(html.includes("file:///D:/桌面/是风动/头像/是风动.jpg"), "renderer/index.html should use the requested cover image");
  assert.ok(css.includes(".status-box"), "renderer/styles.css should define compact status boxes");
  assert.ok(css.includes(".system-fab"), "renderer/styles.css should define the floating system button");
  assert.ok(css.includes(".settings-backdrop"), "renderer/styles.css should define the settings modal overlay");
  assert.ok(css.includes(".status-focus-backdrop"), "renderer/styles.css should define the status focus overlay");
  assert.ok(js.includes("还有 ${items.length - 3} 项"), "renderer/app.js should summarize overflowed status tasks");
  assert.ok(js.includes("toggleSettingsModal"), "renderer/app.js should support toggling the settings modal");
  assert.ok(css.includes("-webkit-line-clamp: 4"), "renderer/styles.css should clamp task cards");
  assert.ok(css.includes(".modal-backdrop"), "renderer/styles.css should include history modal styles");
}

async function main() {
  verifyRendererContract();

  const runtimeHome = path.join(repoRoot, "outputs", `verify-runtime-${Date.now()}`);
  fs.mkdirSync(runtimeHome, { recursive: true });

  const originalEnv = {
    AGENT_DESK_HOME: process.env.AGENT_DESK_HOME,
    AGENT_DESK_DATA_DIR: process.env.AGENT_DESK_DATA_DIR,
    AGENT_DESK_APP_DIR: process.env.AGENT_DESK_APP_DIR
  };
  try {
    delete process.env.AGENT_DESK_HOME;
    delete process.env.AGENT_DESK_DATA_DIR;
    delete process.env.AGENT_DESK_APP_DIR;

    const app = createFakeApp(runtimeHome);
    const store = createStore();
    const defaultPaths = store.paths(app);
    assert.equal(defaultPaths.dataDir, path.join(repoRoot, "data", "agent-desk"));
    assert.equal(defaultPaths.workspaceDir, path.join(repoRoot, "data", "agent-desk", "workspace"));

    process.env.AGENT_DESK_HOME = runtimeHome;
    process.env.AGENT_DESK_DATA_DIR = runtimeHome;
    process.env.AGENT_DESK_APP_DIR = repoRoot;
    const orchestrator = new Orchestrator({ store, app });
    orchestrator.bootstrap();

    orchestrator.getSnapshot().agents.forEach((agent) => {
      orchestrator.updateAgent({
        id: agent.id,
        updates: {
          provider: {
            type: "mock",
            source: "manual"
          }
        }
      });
    });

    const workspaceId = orchestrator.getSnapshot().workspaces[0].id;
    const agentNames = orchestrator.getSnapshot().agents.map((agent) => agent.name);
    assert.deepEqual(agentNames, ["ChatGPT / Codex", "Hermes", "Claude Code", "Reviewer"]);
    assert.equal(orchestrator.getSnapshot().settings.workflowMode, "team");

    orchestrator.updateSettings({ workflowMode: "single", autoBroadcast: false });
    const singleTask = await orchestrator.createTask({
      workspaceId,
      title: "Single Mode Smoke",
      prompt: "Verify single-agent execution."
    });
    const finishedSingleTask = await waitForTerminalTask(orchestrator, singleTask.id);
    assert.equal(finishedSingleTask.status, "completed");
    assert.equal(finishedSingleTask.agentIds.length, 1);
    assert.equal(finishedSingleTask.results.length, 1);
    assert.equal(finishedSingleTask.agentIds[0], "coordinator");

    orchestrator.updateSettings({ workflowMode: "team", providerRouting: "per-agent" });
    const teamTask = await orchestrator.createTask({
      workspaceId,
      title: "Team Mode Smoke",
      prompt: "Verify coordinated parallel execution."
    });
    const finishedTeamTask = await waitForTerminalTask(orchestrator, teamTask.id);
    assert.equal(finishedTeamTask.status, "completed");
    assert.deepEqual(finishedTeamTask.agentIds, ["coordinator", "researcher", "executor"]);
    assert.equal(finishedTeamTask.results.length, 3);

    const batchTasks = await orchestrator.createTasks({
      workspaceId,
      items: [
        { title: "Batch Research", prompt: "Collect the inputs.", agentIds: ["researcher"] },
        { title: "Batch Build", prompt: "Produce a deliverable.", agentIds: ["executor", "critic"] }
      ]
    });
    assert.equal(batchTasks.length, 2);
    const finishedBatchTasks = await Promise.all(batchTasks.map((task) => waitForTerminalTask(orchestrator, task.id)));
    assert.deepEqual(
      finishedBatchTasks.map((task) => task.status),
      ["completed", "completed"]
    );
    assert.equal(finishedBatchTasks[0].results.length, 1);
    assert.equal(finishedBatchTasks[1].results.length, 2);

    const reviewTask = await orchestrator.requestReview({ taskId: finishedBatchTasks[0].id });
    const finishedReviewTask = await waitForTerminalTask(orchestrator, reviewTask.id);
    assert.equal(finishedReviewTask.status, "completed");
    assert.equal(finishedReviewTask.taskType, "review");
    assert.equal(finishedReviewTask.parentTaskId, finishedBatchTasks[0].id);

    const parentInReview = orchestrator.getTask(finishedBatchTasks[0].id);
    assert.equal(parentInReview.status, "review");
    assert.equal(parentInReview.reviewTaskId, finishedReviewTask.id);
    assert.ok(parentInReview.reviewSummary, "review summary should be written back to the source task");

    const approvedTask = orchestrator.approveTask(parentInReview.id);
    assert.equal(approvedTask.status, "completed");

    const plannedRoot = await orchestrator.createPlannedTask({
      workspaceId,
      title: "Planned Flow Smoke",
      prompt: "Plan, execute, and review a small work item."
    });
    const finishedPlannedRoot = await waitForTerminalTask(orchestrator, plannedRoot.id);
    assert.equal(finishedPlannedRoot.status, "completed");
    const plannedChildren = orchestrator
      .getSnapshot()
      .tasks.filter((task) => task.parentTaskId === plannedRoot.id && task.taskType.startsWith("planned-"));
    assert.ok(plannedChildren.length >= 3, "planned task should create child steps");

    orchestrator.writeWorkspaceFile("drafts/check.txt", "ok");
    assert.equal(orchestrator.readWorkspaceFile("drafts/check.txt"), "ok");
    const listedDrafts = orchestrator.listWorkspaceFiles("drafts");
    assert.ok(listedDrafts.some((entry) => entry.name === "check.txt" && entry.type === "file"));
    assert.throws(() => orchestrator.writeWorkspaceFile(".", "bad"), /relative file path/);
    await assert.rejects(() => orchestrator.toolGateway.write_file.execute({ content: "bad" }), /relative file path/);
    const updatedTask = orchestrator.updateTask(finishedBatchTasks[0].id, {
      title: "Batch Research Revised",
      prompt: "Collect revised inputs."
    });
    assert.equal(updatedTask.title, "Batch Research Revised");
    assert.equal(updatedTask.prompt, "Collect revised inputs.");

    const redispatchedTask = await orchestrator.createTask({
      workspaceId,
      title: "Batch Research Follow-up",
      prompt: "Continue from revised task.",
      agentIds: ["researcher"],
      sourceTaskId: updatedTask.id
    });
    const finishedRedispatchedTask = await waitForTerminalTask(orchestrator, redispatchedTask.id);
    assert.equal(finishedRedispatchedTask.sourceTaskId, updatedTask.id);

    const bridgeInfo = buildMcpBridgeInfo({ app, store, port: 17821 });
    assert.equal(bridgeInfo.bridgeUrl, "http://127.0.0.1:17821");
    assert.ok(bridgeInfo.mcpJson.includes("\"agent-desk\""));
    assert.equal(bridgeInfo.config.env.AGENT_DESK_APP_DIR, repoRoot);

    console.log(
      JSON.stringify(
        {
          ok: true,
          checks: [
            "renderer contract",
            "project-local data path",
            "single mode task",
            "team mode task",
            "batch dispatch",
            "review request",
            "review approve",
            "planned task flow",
            "workspace files",
            "tool path validation",
            "history task editing",
            "mcp bridge info"
          ],
          runtimeHome
        },
        null,
        2
      )
    );
  } finally {
    if (originalEnv.AGENT_DESK_HOME === undefined) {
      delete process.env.AGENT_DESK_HOME;
    } else {
      process.env.AGENT_DESK_HOME = originalEnv.AGENT_DESK_HOME;
    }
    if (originalEnv.AGENT_DESK_DATA_DIR === undefined) {
      delete process.env.AGENT_DESK_DATA_DIR;
    } else {
      process.env.AGENT_DESK_DATA_DIR = originalEnv.AGENT_DESK_DATA_DIR;
    }
    if (originalEnv.AGENT_DESK_APP_DIR === undefined) {
      delete process.env.AGENT_DESK_APP_DIR;
    } else {
      process.env.AGENT_DESK_APP_DIR = originalEnv.AGENT_DESK_APP_DIR;
    }
  }
}

main().catch((error) => {
  console.error(error.stack || error.message);
  process.exitCode = 1;
});
