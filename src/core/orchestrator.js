const fs = require("fs");
const path = require("path");
const EventEmitter = require("events");
const { randomUUID } = require("crypto");
const { createProvider, parseStructuredPayload } = require("./providers");
const { discoverCcSwitchProviders, publicConfig } = require("./cc-switch");

function now() {
  return new Date().toISOString();
}

function clampWorkspacePath(baseDir, targetPath) {
  const resolvedBase = path.resolve(baseDir);
  const resolvedTarget = path.resolve(baseDir, targetPath);
  if (!(resolvedTarget === resolvedBase || resolvedTarget.startsWith(`${resolvedBase}${path.sep}`))) {
    throw new Error("Path escapes workspace root.");
  }
  return resolvedTarget;
}

function ensureRelativeFilePath(targetPath, label = "path") {
  const raw = String(targetPath || "").trim().replaceAll("\\", "/");
  if (!raw || raw === "." || raw.endsWith("/")) {
    throw new Error(`${label} must be a relative file path like "drafts/index.html".`);
  }
  return raw;
}

function createDefaultAgents() {
  return [
    {
      id: "coordinator",
      name: "ChatGPT / Codex",
      role: "分发任务、统筹协作、汇总结果",
      provider: { type: "mock" },
      enabled: true,
      systemPrompt:
        "You are the coordinator agent. You break tasks into subtasks, assign responsibilities, and produce concise synthesis."
    },
    {
      id: "researcher",
      name: "Hermes",
      role: "查资料、归纳信息、发现依赖",
      provider: { type: "mock" },
      enabled: true,
      systemPrompt:
        "You are the research agent. You extract relevant facts, structure findings, and identify follow-up questions."
    },
    {
      id: "executor",
      name: "Claude Code",
      role: "执行、改代码、整理产物",
      provider: { type: "mock" },
      enabled: true,
      systemPrompt:
        "You are the execution agent. You prefer safe, explicit tool calls and keep actions minimal and auditable."
    },
    {
      id: "critic",
      name: "Reviewer",
      role: "审核、找问题、补遗漏",
      provider: { type: "mock" },
      enabled: true,
      systemPrompt:
        "You are the critic agent. You inspect outputs for errors, missing coverage, and risk."
    }
  ];
}

function createDefaultState(workspaceDir) {
  const defaultWorkspace = {
    id: randomUUID(),
    name: "Main Workspace",
    createdAt: now(),
    taskIds: [],
    activeTaskId: null
  };

  return {
    version: 1,
    createdAt: now(),
    workspaceDir,
    settings: {
      theme: "obsidian",
      autoBroadcast: true,
      providerRouting: "per-agent",
      workflowMode: "team"
    },
    agents: createDefaultAgents(),
    templates: [],
    workspaces: [defaultWorkspace],
    tasks: [],
    messages: [
      {
        id: randomUUID(),
        type: "system",
        workspaceId: defaultWorkspace.id,
        text: "本地多智能体工作台已启动。",
        createdAt: now()
      }
    ]
  };
}

function normalizeAgent(agent, index) {
  const source = agent && typeof agent === "object" ? agent : {};
  return {
    id: String(source.id || `agent_${index + 1}`),
    name: String(source.name || `Agent ${index + 1}`),
    role: String(source.role || "通用智能体"),
    provider: {
      type: "mock",
      ...(source.provider && typeof source.provider === "object" ? source.provider : {})
    },
    enabled: source.enabled !== false,
    systemPrompt: String(source.systemPrompt || "You are a helpful local agent.")
  };
}

function normalizeWorkspace(workspace, index) {
  const source = workspace && typeof workspace === "object" ? workspace : {};
  return {
    id: String(source.id || `workspace_${index + 1}`),
    name: String(source.name || `Workspace ${index + 1}`),
    createdAt: source.createdAt || now(),
    taskIds: Array.isArray(source.taskIds) ? source.taskIds : [],
    activeTaskId: source.activeTaskId || null
  };
}

function normalizeState(nextState, workspaceDir) {
  const base = createDefaultState(workspaceDir);
  const source = nextState && typeof nextState === "object" ? nextState : {};
  return {
    ...base,
    ...source,
    workspaceDir,
    settings: {
      ...base.settings,
      ...(source.settings || {})
    },
    agents:
      Array.isArray(source.agents) && source.agents.length
        ? source.agents.map(normalizeAgent)
        : base.agents.map(normalizeAgent),
    templates: Array.isArray(source.templates) ? source.templates : [],
    workspaces:
      Array.isArray(source.workspaces) && source.workspaces.length
        ? source.workspaces.map(normalizeWorkspace)
        : base.workspaces.map(normalizeWorkspace),
    tasks: normalizeTasks(source.tasks),
    messages: Array.isArray(source.messages) ? source.messages : base.messages,
    version: typeof source.version === "number" ? source.version : base.version,
    createdAt: source.createdAt || base.createdAt
  };
}

function resolveDefaultAgents(state, payload) {
  const enabledAgents = state.agents.filter((agent) => agent.enabled);
  if ((payload.agentIds || []).length) {
    return state.agents.filter((agent) => payload.agentIds.includes(agent.id) && agent.enabled);
  }

  if (state.settings?.workflowMode === "single") {
    return enabledAgents.slice(0, 1);
  }

  const routing = state.settings?.providerRouting || "per-agent";
  if (routing === "broadcast") {
    return enabledAgents;
  }
  if (routing === "coordinator-first") {
    const coordinator = enabledAgents.find((agent) => agent.id === "coordinator");
    const rest = enabledAgents.filter((agent) => agent.id !== "coordinator").slice(0, 2);
    return coordinator ? [coordinator, ...rest] : enabledAgents.slice(0, 3);
  }
  return enabledAgents.slice(0, 3);
}

function pickAgentByIdOrRole(state, roleOrId) {
  const byId = state.agents.find((agent) => agent.id === roleOrId && agent.enabled);
  if (byId) {
    return byId;
  }
  const lower = String(roleOrId || "").toLowerCase();
  return state.agents.find((agent) => agent.enabled && (agent.id === lower || agent.role.includes(roleOrId) || agent.name.toLowerCase().includes(lower))) || null;
}

function defaultTaskPlan(root) {
  return [
    {
      key: "research",
      title: `${root.title} - Research`,
      prompt: `研究并梳理以下任务的背景、约束、关键事实和风险。\n\n原始任务：\n${root.prompt}`,
      agentRole: "researcher",
      dependsOn: []
    },
    {
      key: "execute",
      title: `${root.title} - Execute`,
      prompt: `基于上游研究结果，执行这个任务并产出可交付结果。\n\n原始任务：\n${root.prompt}`,
      agentRole: "executor",
      dependsOn: ["research"]
    },
    {
      key: "review",
      title: `${root.title} - Review`,
      prompt: `审阅执行结果，指出错误、遗漏和风险，并给出修正建议。\n\n原始任务：\n${root.prompt}`,
      agentRole: "critic",
      dependsOn: ["execute"]
    }
  ];
}

function normalizePlanKey(value, fallback) {
  const base = String(value || fallback || "").trim().toLowerCase();
  return base.replace(/[^a-z0-9_-]+/g, "_").replace(/^_+|_+$/g, "") || String(fallback || "step");
}

function normalizePlanSteps(rawSteps, root) {
  if (!Array.isArray(rawSteps) || rawSteps.length === 0) {
    return [];
  }

  const normalized = [];
  const usedKeys = new Set();

  rawSteps.forEach((step, index) => {
    if (!step || typeof step !== "object" || Array.isArray(step)) {
      return;
    }

    const fallbackKey = `step_${index + 1}`;
    let key = normalizePlanKey(step.key, fallbackKey);
    let suffix = 2;
    while (usedKeys.has(key)) {
      key = `${normalizePlanKey(step.key, fallbackKey)}_${suffix++}`;
    }
    usedKeys.add(key);

    const title = String(step.title || `${root.title} - Step ${index + 1}`).trim() || `${root.title} - Step ${index + 1}`;
    const prompt = String(step.prompt || root.prompt).trim() || root.prompt;
    const agentRoleCandidate = String(step.agentRole || step.agentId || "").trim().toLowerCase();
    const agentRole =
      agentRoleCandidate ||
      (index === 0 ? "researcher" : index === rawSteps.length - 1 ? "critic" : "executor");
    const dependsOn = Array.isArray(step.dependsOn)
      ? Array.from(
          new Set(
            step.dependsOn
              .map((item) => normalizePlanKey(item, ""))
              .filter(Boolean)
              .filter((item) => item !== key)
          )
        )
      : [];

    normalized.push({
      key,
      title,
      prompt,
      agentRole,
      dependsOn
    });
  });

  const validKeys = new Set(normalized.map((step) => step.key));
  for (const step of normalized) {
    step.dependsOn = step.dependsOn.filter((dependency) => validKeys.has(dependency));
  }

  return normalized;
}

function hasPlanCycle(plan) {
  const stepMap = new Map(plan.map((step) => [step.key, step]));
  const visiting = new Set();
  const visited = new Set();

  function visit(key) {
    if (visited.has(key)) {
      return false;
    }
    if (visiting.has(key)) {
      return true;
    }
    visiting.add(key);
    const step = stepMap.get(key);
    for (const dependency of step?.dependsOn || []) {
      if (stepMap.has(dependency) && visit(dependency)) {
        return true;
      }
    }
    visiting.delete(key);
    visited.add(key);
    return false;
  }

  for (const step of plan) {
    if (visit(step.key)) {
      return true;
    }
  }
  return false;
}

function normalizeTask(task) {
  const source = task && typeof task === "object" ? task : {};
  const dependencyTaskIds = Array.isArray(source.dependencyTaskIds) ? source.dependencyTaskIds : [];
  return {
    ...source,
    id: String(source.id || randomUUID()),
    workspaceId: String(source.workspaceId || ""),
    title: String(source.title || "Untitled Task"),
    prompt: String(source.prompt || ""),
    agentIds: Array.isArray(source.agentIds) ? source.agentIds.map(String) : [],
    parentTaskId: source.parentTaskId || null,
    sourceTaskId: source.sourceTaskId || null,
    dependencyTaskIds,
    taskType: source.taskType || "manual",
    status: source.status || "queued",
    createdAt: source.createdAt || now(),
    updatedAt: source.updatedAt || source.createdAt || now(),
    results: Array.isArray(source.results) ? source.results : [],
    logs: Array.isArray(source.logs) ? source.logs : [],
    errors: Array.isArray(source.errors) ? source.errors : []
  };
}

function normalizeTasks(tasks) {
  return Array.isArray(tasks) ? tasks.map(normalizeTask) : [];
}

function isTerminalTaskStatus(status) {
  return status === "completed" || status === "failed" || status === "cancelled";
}

function canStartTask(state, task) {
  if (!task.dependencyTaskIds || task.dependencyTaskIds.length === 0) {
    return true;
  }
  return task.dependencyTaskIds.every((dependencyId) => {
    const dependency = state.tasks.find((item) => item.id === dependencyId);
    if (!dependency) {
      return false;
    }
    if (task.taskType === "review") {
      return dependency.status === "completed" || dependency.status === "review";
    }
    return dependency.status === "completed";
  });
}

function getTaskDependencies(state, task) {
  return (task.dependencyTaskIds || [])
    .map((dependencyId) => state.tasks.find((item) => item.id === dependencyId))
    .filter(Boolean);
}

function getDependencyFailure(state, task) {
  const dependencies = getTaskDependencies(state, task);
  const missing = (task.dependencyTaskIds || []).filter(
    (dependencyId) => !state.tasks.some((item) => item.id === dependencyId)
  );
  const failed = dependencies.filter((dependency) => dependency.status === "failed");
  const cancelled = dependencies.filter((dependency) => dependency.status === "cancelled");

  if (missing.length) {
    return `依赖任务不存在：${missing.length} 个`;
  }
  if (failed.length) {
    return `依赖任务失败：${failed.map((dependency) => dependency.title).join("、")}`;
  }
  if (cancelled.length) {
    return `依赖任务已取消：${cancelled.map((dependency) => dependency.title).join("、")}`;
  }
  return "";
}

function summarizeContext(state, workspaceId, task) {
  const recentMessages = state.messages
    .filter((message) => message.workspaceId === workspaceId)
    .slice(0, 8)
    .map((message) => `${message.type.toUpperCase()}: ${message.text}`)
    .join("\n");

  const activeTasks = state.tasks
    .filter((item) => item.workspaceId === workspaceId)
    .slice(0, 5)
    .map((item) => `${item.status.toUpperCase()} ${item.title}`)
    .join("\n");

  return [
    `Workspace: ${task.workspaceName}`,
    recentMessages ? `Recent messages:\n${recentMessages}` : "Recent messages: none",
    activeTasks ? `Recent tasks:\n${activeTasks}` : "Recent tasks: none"
  ].join("\n\n");
}

function createToolGateway(app, workspaceDir) {
  const safeRoot = path.join(workspaceDir, "files");
  fs.mkdirSync(safeRoot, { recursive: true });

  return {
    list_files: {
      name: "list_files",
      description: `List files and folders under the managed workspace root: ${safeRoot}. Optional args.path must be a relative directory path like "." or "drafts".`,
      async execute(args = {}) {
        const dir = clampWorkspacePath(safeRoot, args.path || ".");
        const entries = fs.readdirSync(dir, { withFileTypes: true });
        return entries.map((entry) => ({
          name: entry.name,
          type: entry.isDirectory() ? "dir" : "file"
        }));
      }
    },
    read_file: {
      name: "read_file",
      description: `Read a UTF-8 text file from the managed workspace root: ${safeRoot}. args.path is required and must be a relative file path like "drafts/index.html".`,
      async execute(args = {}) {
        const relativePath = ensureRelativeFilePath(args.path, "read_file.path");
        const filePath = clampWorkspacePath(safeRoot, relativePath);
        return fs.readFileSync(filePath, "utf8");
      }
    },
    write_file: {
      name: "write_file",
      description: `Write a UTF-8 text file to the managed workspace root: ${safeRoot}. args.path is required and must be a relative file path like "drafts/index.html".`,
      async execute(args = {}) {
        const relativePath = ensureRelativeFilePath(args.path, "write_file.path");
        const filePath = clampWorkspacePath(safeRoot, relativePath);
        fs.mkdirSync(path.dirname(filePath), { recursive: true });
        fs.writeFileSync(filePath, String(args.content || ""), "utf8");
        return { ok: true, path: filePath };
      }
    },
    open_external: {
      name: "open_external",
      description: "Open a safe https/http URL in the default browser.",
      async execute(args = {}) {
        const url = String(args.url || "");
        if (!/^https?:\/\//i.test(url)) {
          throw new Error("Only http/https URLs are allowed.");
        }
        await app.whenReady();
        const { shell } = require("electron");
        await shell.openExternal(url);
        return { ok: true, url };
      }
    }
  };
}

class Orchestrator extends EventEmitter {
  constructor({ store, app }) {
    super();
    this.store = store;
    this.app = app;
    this.state = null;
    this.toolGateway = null;
    this.activeRuns = new Map();
    this.runtimeProviderConfigs = new Map();
    this.ccSwitchSnapshot = null;
    this.ccSwitchWatchers = [];
    this.ccSwitchSyncTimer = null;
  }

  onStateChange(callback) {
    this.on("state-change", callback);
  }

  persist() {
    this.store.save(this.app, this.state);
    this.emit("state-change", this.getSnapshot());
  }

  bootstrap() {
    const paths = this.store.paths(this.app);
    const loaded = this.store.load(this.app);
    this.state = normalizeState(loaded, paths.workspaceDir);
    for (const task of this.state.tasks) {
      if (task.status === "running") {
        task.status = "failed";
        task.updatedAt = now();
        task.summary = "应用重启时任务仍在运行，已标记为失败，可重试。";
        task.errors.push({ at: now(), message: "Interrupted by application restart." });
      }
    }
    this.syncCcSwitchProviders({ persist: false });
    this.watchCcSwitchConfig();
    fs.mkdirSync(paths.workspaceDir, { recursive: true });
    this.workspaceFilesRoot = path.join(paths.workspaceDir, "files");
    fs.mkdirSync(this.workspaceFilesRoot, { recursive: true });
    this.toolGateway = createToolGateway(this.app, paths.workspaceDir);
    this.persist();
    this.flushAllBlockedTasks();
  }

  getSnapshot() {
    return JSON.parse(JSON.stringify(this.state));
  }

  getTask(taskId) {
    return this.state.tasks.find((item) => item.id === taskId) || null;
  }

  createWorkspace(name) {
    const workspace = {
      id: randomUUID(),
      name: name || `Workspace ${this.state.workspaces.length + 1}`,
      createdAt: now(),
      taskIds: [],
      activeTaskId: null
    };
    this.state.workspaces.push(workspace);
    this.persist();
    return workspace;
  }

  updateAgent(payload) {
    const agent = this.state.agents.find((item) => item.id === payload.id);
    if (!agent) {
      throw new Error("Agent not found.");
    }
    const updates = { ...(payload.updates || {}) };
    if (updates.provider) {
      updates.provider = { ...(agent.provider || {}), ...updates.provider };
      if (agent.provider?.source === "cc-switch" && !payload.updates.provider.source) {
        updates.provider.source = "cc-switch";
      } else if (!payload.updates.provider.source) {
        updates.provider.source = "manual";
      }
    }
    Object.assign(agent, updates);
    this.persist();
    return agent;
  }

  updateSettings(payload) {
    Object.assign(this.state.settings, payload || {});
    this.persist();
    return this.state.settings;
  }

  updateTask(taskId, updates = {}) {
    const task = this.getTask(taskId);
    if (!task) {
      throw new Error("Task not found.");
    }
    const next = updates && typeof updates === "object" ? updates : {};
    if (Object.prototype.hasOwnProperty.call(next, "title")) {
      task.title = String(next.title || "").trim() || task.title;
    }
    if (Object.prototype.hasOwnProperty.call(next, "prompt")) {
      task.prompt = String(next.prompt || "");
    }
    if (Object.prototype.hasOwnProperty.call(next, "summary")) {
      task.summary = String(next.summary || "");
    }
    if (Array.isArray(next.agentIds)) {
      task.agentIds = next.agentIds.map(String);
    }
    task.updatedAt = now();
    this.state.messages.unshift({
      id: randomUUID(),
      type: "system",
      workspaceId: task.workspaceId,
      text: `任务已更新：${task.title}`,
      createdAt: now()
    });
    this.persist();
    return task;
  }

  syncCcSwitchProviders({ persist = true } = {}) {
    const discovered = discoverCcSwitchProviders();
    this.ccSwitchSnapshot = discovered;
    const bindings = {
      coordinator: "codex",
      researcher: "hermes",
      executor: "claude",
      critic: "claude"
    };

    for (const [agentId, sourceId] of Object.entries(bindings)) {
      const agent = this.state.agents.find((item) => item.id === agentId);
      const config = discovered.configs[sourceId];
      if (!agent || !config) {
        continue;
      }
      this.runtimeProviderConfigs.set(agent.id, config);
      if (!agent.provider?.source || agent.provider.source === "cc-switch") {
        agent.provider = publicConfig(config);
      }
    }

    this.state.settings.integrations = {
      ...(this.state.settings.integrations || {}),
      ccSwitch: {
        connected: Object.values(discovered.configs).every((config) => Boolean(config.baseUrl && config.model && config.apiKey)),
        checkedAt: now(),
        homeDir: discovered.homeDir,
        bindings,
        providers: discovered.publicConfigs
      }
    };
    if (persist) {
      this.persist();
    }
    return this.state.settings.integrations.ccSwitch;
  }

  watchCcSwitchConfig() {
    for (const watcher of this.ccSwitchWatchers) {
      try {
        watcher.close();
      } catch {
        // Ignore an already closed watcher.
      }
    }
    this.ccSwitchWatchers = [];
    const discovered = this.ccSwitchSnapshot || discoverCcSwitchProviders();
    const files = [
      discovered.switchPath,
      discovered.configs.claude?.sourcePath,
      discovered.configs.hermes?.sourcePath,
      discovered.configs.codex?.sourcePath
    ].filter(Boolean);

    for (const filePath of files) {
      try {
        const watcher = fs.watch(filePath, { persistent: false }, () => {
          clearTimeout(this.ccSwitchSyncTimer);
          this.ccSwitchSyncTimer = setTimeout(() => {
            this.syncCcSwitchProviders();
          }, 350);
        });
        this.ccSwitchWatchers.push(watcher);
      } catch {
        // A missing config file can appear later after cc-switch creates it.
      }
    }
  }

  getProviderConfig(agent) {
    if (agent?.provider?.source === "cc-switch") {
      const latest = discoverCcSwitchProviders().configs;
      const sourceId = agent.provider.sourceApp;
      if (latest[sourceId]) {
        this.runtimeProviderConfigs.set(agent.id, latest[sourceId]);
        return latest[sourceId];
      }
    }
    return agent?.provider || this.runtimeProviderConfigs.get(agent?.id) || {};
  }

  startTask(task) {
    if (!task) {
      throw new Error("Task not found.");
    }
    if (this.activeRuns.has(task.id) || task.status === "running" || isTerminalTaskStatus(task.status)) {
      return task;
    }
    if (!canStartTask(this.state, task)) {
      task.status = "blocked";
      task.updatedAt = now();
      this.persist();
      return task;
    }
    const controller = new AbortController();
    this.activeRuns.set(task.id, controller);
    this.runTask(task.id, controller.signal)
      .catch((error) => {
        if (error?.message === "Aborted") {
          return;
        }
        task.status = "failed";
        task.updatedAt = now();
        task.logs.push({ at: now(), level: "error", text: error.message });
        task.errors.push({ at: now(), message: error.message });
        task.summary = `任务失败：${task.title}`;
        this.state.messages.unshift({
          id: randomUUID(),
          type: "error",
          workspaceId: task.workspaceId,
          text: `任务失败：${error.message}`,
          createdAt: now()
        });
        this.persist();
      })
      .finally(() => {
        this.activeRuns.delete(task.id);
        this.flushBlockedTasks(task.workspaceId);
      });
    return task;
  }

  flushBlockedTasks(workspaceId) {
    let progressed = true;
    while (progressed) {
      progressed = false;
      const readyTasks = this.state.tasks.filter(
        (task) =>
          task.workspaceId === workspaceId &&
          task.status === "blocked" &&
          (canStartTask(this.state, task) || getDependencyFailure(this.state, task)) &&
          !this.activeRuns.has(task.id)
      );
      for (const task of readyTasks) {
        const dependencyFailure = getDependencyFailure(this.state, task);
        if (dependencyFailure) {
          task.status = dependencyFailure.includes("已取消") ? "cancelled" : "failed";
          task.updatedAt = now();
          task.summary = `${dependencyFailure}，任务不会继续执行。`;
          task.errors.push({ at: now(), message: dependencyFailure });
          this.state.messages.unshift({
            id: randomUUID(),
            type: "error",
            workspaceId: task.workspaceId,
            text: `${task.title}：${dependencyFailure}`,
            createdAt: now()
          });
          this.persist();
          progressed = true;
          continue;
        }
        task.status = "queued";
        task.updatedAt = now();
        this.persist();
        this.startTask(task);
        progressed = true;
      }
    }
  }

  flushAllBlockedTasks() {
    const workspaceIds = new Set(this.state.workspaces.map((workspace) => workspace.id));
    for (const workspaceId of workspaceIds) {
      this.flushBlockedTasks(workspaceId);
    }
  }

  addTemplate(payload) {
    const template = {
      id: randomUUID(),
      name: payload.name || `Template ${this.state.templates.length + 1}`,
      title: payload.title || "Untitled Task",
      prompt: payload.prompt || "",
      agentIds: Array.isArray(payload.agentIds) ? payload.agentIds : [],
      createdAt: now()
    };
    this.state.templates.unshift(template);
    this.persist();
    return template;
  }

  async createTasks(payload = {}) {
    const items = Array.isArray(payload.items) ? payload.items : [];
    if (!items.length) {
      throw new Error("No batch items provided.");
    }
    const workspaceId = payload.workspaceId || this.state.workspaces[0].id;
    const created = [];
    for (const item of items) {
      created.push(
        await this.createTask({
          workspaceId,
          title: item.title,
          prompt: item.prompt,
          agentIds: Array.isArray(item.agentIds) ? item.agentIds : item.agentId ? [item.agentId] : [],
          dependencyTaskIds: Array.isArray(item.dependencyTaskIds) ? item.dependencyTaskIds : [],
          parentTaskId: item.parentTaskId || null,
          taskType: item.taskType || "manual",
          deferStart: item.deferStart
        })
      );
    }
    return created;
  }

  async requestReview(payload = {}) {
    const source = this.getTask(payload.taskId);
    if (!source) {
      throw new Error("Task not found.");
    }
    if (source.reviewTaskId) {
      const existing = this.getTask(source.reviewTaskId);
      if (existing) {
        return existing;
      }
    }
    if (source.status !== "completed") {
      throw new Error("Task must be completed before review.");
    }

    const reviewer =
      pickAgentByIdOrRole(this.state, payload.agentId || payload.reviewerId || "critic") ||
      pickAgentByIdOrRole(this.state, "critic");
    if (!reviewer) {
      throw new Error("Reviewer agent not found.");
    }

    source.status = "review";
    source.updatedAt = now();
    source.summary = source.summary || "等待审核。";

    const reviewTask = await this.createTask({
      workspaceId: source.workspaceId,
      parentTaskId: source.id,
      dependencyTaskIds: [source.id],
      title: payload.title || `${source.title} - Review`,
      prompt:
        payload.prompt ||
        [
          "请审核这个任务的结果，指出问题并给出修正建议。",
          `原任务：${source.title}`,
          source.summary ? `摘要：${source.summary}` : `说明：${source.prompt}`
        ].join("\n\n"),
      agentIds: [reviewer.id],
      taskType: "review"
    });

    source.reviewTaskId = reviewTask.id;
    this.persist();
    return reviewTask;
  }

  approveTask(taskId) {
    const task = this.getTask(taskId);
    if (!task) {
      throw new Error("Task not found.");
    }
    task.status = "completed";
    task.updatedAt = now();
    task.summary = task.summary || `审核通过：${task.title}`;
    this.persist();
    return task;
  }

  deleteTemplate(templateId) {
    this.state.templates = this.state.templates.filter((template) => template.id !== templateId);
    this.persist();
    return this.state.templates;
  }

  exportState() {
    return this.getSnapshot();
  }

  importState(nextState) {
    const paths = this.store.paths(this.app);
    this.state = normalizeState(nextState, paths.workspaceDir);
    this.activeRuns.clear();
    this.runtimeProviderConfigs.clear();
    this.syncCcSwitchProviders({ persist: false });
    this.watchCcSwitchConfig();
    fs.mkdirSync(paths.workspaceDir, { recursive: true });
    this.workspaceFilesRoot = path.join(paths.workspaceDir, "files");
    fs.mkdirSync(this.workspaceFilesRoot, { recursive: true });
    this.toolGateway = createToolGateway(this.app, paths.workspaceDir);
    this.persist();
    this.flushAllBlockedTasks();
    return this.getSnapshot();
  }

  async buildTaskPlan(root) {
    const coordinator = pickAgentByIdOrRole(this.state, "coordinator");
    if (!coordinator) {
      return defaultTaskPlan(root);
    }

    try {
      const provider = createProvider(this.getProviderConfig(coordinator));
      const draft = await provider.complete({
        agent: coordinator,
        task: root,
        context: [
          `You are planning a multi-agent task.`,
          `Return JSON only with a "steps" array.`,
          `Each step should have: key, title, prompt, agentRole, dependsOn.`,
          `The root task title is: ${root.title}`,
          `The root task prompt is: ${root.prompt}`
        ].join("\n"),
        tools: [],
        signal: undefined
      });
      const parsed = parseStructuredPayload(draft.rawText || draft.text) || draft.structured;
      const plan = normalizePlanSteps(parsed?.steps, root);
      if (!plan.length || hasPlanCycle(plan)) {
        return defaultTaskPlan(root);
      }

      return plan;
    } catch {
      return defaultTaskPlan(root);
    }
  }

  listWorkspaceFiles(relativePath = ".") {
    const dir = clampWorkspacePath(this.workspaceFilesRoot, relativePath || ".");
    return fs.readdirSync(dir, { withFileTypes: true }).map((entry) => ({
      name: entry.name,
      path: path.posix.join(String(relativePath || ".").replace(/\\/g, "/"), entry.name).replace(/\/+/g, "/"),
      type: entry.isDirectory() ? "dir" : "file"
    }));
  }

  readWorkspaceFile(relativePath) {
    const filePath = clampWorkspacePath(this.workspaceFilesRoot, ensureRelativeFilePath(relativePath, "path"));
    return fs.readFileSync(filePath, "utf8");
  }

  writeWorkspaceFile(relativePath, content) {
    const filePath = clampWorkspacePath(this.workspaceFilesRoot, ensureRelativeFilePath(relativePath, "path"));
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, String(content ?? ""), "utf8");
    return { ok: true, path: filePath };
  }

  async createTask(payload) {
    this.syncCcSwitchProviders({ persist: false });
    const workspaceId = payload.workspaceId || this.state.workspaces[0].id;
    const workspace = this.state.workspaces.find((item) => item.id === workspaceId);
    if (!workspace) {
      throw new Error("Workspace not found.");
    }

    let selectedAgents = resolveDefaultAgents(this.state, payload);
    if (selectedAgents.length === 0) {
      selectedAgents = this.state.agents.filter((agent) => agent.id === "coordinator" && agent.enabled);
    }
    if (selectedAgents.length === 0) {
      selectedAgents = this.state.agents.slice(0, 1);
    }

    const dependencyTaskIds = Array.from(new Set(Array.isArray(payload.dependencyTaskIds) ? payload.dependencyTaskIds : []));
    const parentTaskId = payload.parentTaskId || null;
    const invalidDependencies = dependencyTaskIds.filter((dependencyId) => {
      const dependency = this.getTask(dependencyId);
      return !dependency || dependency.workspaceId !== workspaceId;
    });
    if (invalidDependencies.length) {
      throw new Error(`Invalid dependency task(s): ${invalidDependencies.join(", ")}`);
    }
    if (parentTaskId) {
      const parent = this.getTask(parentTaskId);
      if (!parent || parent.workspaceId !== workspaceId) {
        throw new Error("Parent task must belong to the selected workspace.");
      }
    }
    const task = {
      id: randomUUID(),
      workspaceId,
      workspaceName: workspace.name,
      title: payload.title || "Untitled Task",
      prompt: payload.prompt || "",
      status: "queued",
      parentTaskId,
      dependencyTaskIds,
      taskType: payload.taskType || "manual",
      agentIds: selectedAgents.map((agent) => agent.id),
      sourceTaskId: payload.sourceTaskId || null,
      createdAt: now(),
      updatedAt: now(),
      results: [],
      logs: [],
      errors: []
    };

    this.state.tasks.unshift(task);
    workspace.taskIds.unshift(task.id);
    workspace.activeTaskId = task.id;
    this.state.messages.unshift({
      id: randomUUID(),
      type: "task",
      workspaceId,
      text: `任务已进入队列：${task.title}`,
      createdAt: now()
    });
    if (dependencyTaskIds.length && !canStartTask(this.state, task)) {
      task.status = "blocked";
    }
    this.persist();
    if (payload.deferStart) {
      task.summary = task.summary || "等待手动启动。";
      this.persist();
    } else if (task.status === "blocked") {
      task.summary = `等待依赖任务完成：${task.dependencyTaskIds.length}`;
      if (this.state.settings.autoBroadcast !== false) {
        this.state.messages.unshift({
          id: randomUUID(),
          type: "system",
          workspaceId,
          text: `任务已阻塞：${task.title}`,
          createdAt: now()
        });
      }
      this.persist();
    } else {
      this.startTask(task);
    }
    return task;
  }

  async createPlannedTask(payload) {
    const root = await this.createTask({
      ...payload,
      deferStart: true,
      dependencyTaskIds: [],
      agentIds: ["coordinator"],
      taskType: "planned-root"
    });

    const plan = await this.buildTaskPlan(root);
    const created = new Map();
    const stagedChildren = [];
    for (const step of plan) {
      const agent = pickAgentByIdOrRole(this.state, step.agentRole) || pickAgentByIdOrRole(this.state, "coordinator");
      if (!agent) {
        continue;
      }
      const child = await this.createTask({
        workspaceId: root.workspaceId,
        parentTaskId: root.id,
        title: step.title,
        prompt: step.prompt,
        agentIds: [agent.id],
        dependencyTaskIds: [],
        deferStart: true,
        taskType: `planned-${step.key}`
      });
      created.set(step.key, child.id);
      stagedChildren.push({ step, task: child });
    }

    for (const { step, task: child } of stagedChildren) {
      const dependencyTaskIds = Array.from(
        new Set(
          (step.dependsOn || [])
            .map((key) => created.get(key))
            .filter(Boolean)
            .filter((taskId) => taskId !== child.id)
        )
      );
      child.dependencyTaskIds = dependencyTaskIds;
      child.updatedAt = now();
      if (dependencyTaskIds.length && !canStartTask(this.state, child)) {
        child.status = "blocked";
        child.summary = `等待依赖任务完成：${dependencyTaskIds.length}`;
      } else {
        child.status = "queued";
        child.summary = child.summary || "等待手动启动。";
      }
    }

    const terminalTaskIds = plan.length
      ? plan
          .filter((step) => !plan.some((other) => (other.dependsOn || []).includes(step.key)))
          .map((step) => created.get(step.key))
          .filter(Boolean)
      : [];

    root.dependencyTaskIds = terminalTaskIds;
    root.status = terminalTaskIds.length ? "blocked" : "queued";
    root.summary = terminalTaskIds.length
      ? `已自动拆解为 ${plan.length} 个子任务。`
      : "未生成子任务。";
    root.updatedAt = now();
    this.persist();
    for (const { task: child } of stagedChildren) {
      if (child.status === "queued" && canStartTask(this.state, child)) {
        this.startTask(child);
      }
    }
    if (root.status === "blocked") {
      this.flushBlockedTasks(root.workspaceId);
    } else {
      this.startTask(root);
    }
    return root;
  }

  cancelTask(taskId) {
    const task = this.getTask(taskId);
    if (!task) {
      throw new Error("Task not found.");
    }
    if (isTerminalTaskStatus(task.status)) {
      return task;
    }

    const queue = [task];
    const cancelled = [];
    while (queue.length) {
      const current = queue.shift();
      if (!current || isTerminalTaskStatus(current.status)) {
        continue;
      }
      const controller = this.activeRuns.get(current.id);
      if (controller) {
        controller.abort();
      }
      current.status = "cancelled";
      current.updatedAt = now();
      current.logs.push({ at: now(), level: "info", text: "Task cancelled." });
      current.summary = `任务已取消：${current.title}`;
      cancelled.push(current);
      for (const child of this.state.tasks.filter((candidate) => candidate.parentTaskId === current.id)) {
        queue.push(child);
      }
    }

    this.state.messages.unshift({
      id: randomUUID(),
      type: "system",
      workspaceId: task.workspaceId,
      text: `任务及其子任务已取消：${task.title}（${cancelled.length} 个）`,
      createdAt: now()
    });
    this.persist();
    this.flushBlockedTasks(task.workspaceId);
    return task;
  }

  retryTask(taskId) {
    const task = this.getTask(taskId);
    if (!task) {
      throw new Error("Task not found.");
    }
    if (task.taskType === "planned-root") {
      return this.createPlannedTask({
        workspaceId: task.workspaceId,
        title: task.title,
        prompt: task.prompt
      });
    }
    return this.createTask({
      workspaceId: task.workspaceId,
      title: task.title,
      prompt: task.prompt,
      agentIds: task.agentIds,
      dependencyTaskIds: task.dependencyTaskIds,
      sourceTaskId: task.id,
      taskType: task.taskType
    });
  }

  async runTask(taskId, signal) {
    const task = this.getTask(taskId);
    if (!task) {
      throw new Error("Task not found.");
    }
    if (signal?.aborted) {
      throw new Error("Aborted");
    }

    task.status = "running";
    task.updatedAt = now();
    this.persist();

    const context = summarizeContext(this.state, task.workspaceId, task);
    const selectedAgents = task.agentIds
      .map((agentId) => this.state.agents.find((agent) => agent.id === agentId))
      .filter(Boolean);

    const settledExecutions = await Promise.allSettled(
      selectedAgents.map(async (agent) => {
        if (signal?.aborted) {
          throw new Error("Aborted");
        }
        const provider = createProvider(this.getProviderConfig(agent));
        const tools = Object.values(this.toolGateway);
        if (this.state.settings.autoBroadcast !== false) {
          this.state.messages.unshift({
            id: randomUUID(),
            type: "system",
            workspaceId: task.workspaceId,
            text: `Agent ${agent.name} 正在处理：${task.title}`,
            createdAt: now()
          });
          this.persist();
        }
        const draft = await provider.complete({
          agent,
          task,
          context,
          tools,
          signal
        });
        const executedTools = [];

        const toolCalls = Array.isArray(draft.toolCalls) ? draft.toolCalls.slice(0, 32) : [];
        for (const call of toolCalls) {
          if (signal?.aborted) {
            throw new Error("Aborted");
          }
          if (!call || typeof call !== "object" || !call.name) {
            executedTools.push({ name: "unknown", error: "Malformed tool call" });
            continue;
          }
          const tool = this.toolGateway[call.name];
          if (!tool) {
            executedTools.push({ name: call.name, error: "Unknown tool" });
            continue;
          }
          try {
            const result = await tool.execute(call.args || {});
            executedTools.push({ name: call.name, result });
          } catch (error) {
            const message = `${agent.name}.${call.name}: ${error.message}`;
            executedTools.push({ name: call.name, error: error.message });
            task.errors.push({ at: now(), message });
            this.state.messages.unshift({
              id: randomUUID(),
              type: "error",
              workspaceId: task.workspaceId,
              text: message,
              createdAt: now()
            });
          }
        }

        const finalText = [
          draft.text || "",
          executedTools.length ? `\n工具结果:\n${JSON.stringify(executedTools, null, 2)}` : ""
        ].join("");

        const message = {
          id: randomUUID(),
          type: "agent",
          workspaceId: task.workspaceId,
          agentId: agent.id,
          agentName: agent.name,
          text: finalText.trim(),
          createdAt: now()
        };

        this.state.messages.unshift(message);
        task.results.push({
          agentId: agent.id,
          agentName: agent.name,
          text: finalText.trim(),
          tools: executedTools
        });
        task.updatedAt = now();
        this.persist();

        return { message, agentName: agent.name, text: finalText.trim(), ok: true };
      })
    );

    const successfulExecutions = [];
    let cancelled = false;
    for (const item of settledExecutions) {
      if (item.status === "fulfilled") {
        successfulExecutions.push(item.value);
      } else {
        const message = item.reason?.message || "Unknown agent error";
        if (message === "Aborted" || signal?.aborted) {
          cancelled = true;
          continue;
        }
        task.errors.push({ at: now(), message });
        this.state.messages.unshift({
          id: randomUUID(),
          type: "error",
          workspaceId: task.workspaceId,
          text: message,
          createdAt: now()
        });
      }
    }

    if (cancelled || signal?.aborted) {
      task.status = "cancelled";
      task.updatedAt = now();
      task.summary = `任务已取消：${task.title}`;
      task.logs.push({ at: now(), level: "info", text: "Task cancelled." });
      if (this.state.settings.autoBroadcast !== false) {
        this.state.messages.unshift({
          id: randomUUID(),
          type: "system",
          workspaceId: task.workspaceId,
          text: `任务已取消：${task.title}`,
          createdAt: now()
        });
      }
      this.persist();
      return task;
    }

    const synthesis = this.synthesize(task, successfulExecutions);
    if (this.state.settings.autoBroadcast !== false) {
      this.state.messages.unshift({
        id: randomUUID(),
        type: "system",
        workspaceId: task.workspaceId,
        text: synthesis,
        createdAt: now()
      });
    }

    task.status = successfulExecutions.length > 0 ? "completed" : "failed";
    task.updatedAt = now();
    task.summary = synthesis;
    if (task.taskType === "review" && task.parentTaskId) {
      const parent = this.getTask(task.parentTaskId);
      if (parent) {
        parent.reviewSummary = synthesis;
        parent.reviewTaskId = task.id;
        parent.updatedAt = now();
      }
    }
    this.persist();
    return task;
  }

  synthesize(task, executions) {
    const lines = executions.map((item) => `- ${item.agentName}: ${String(item.text || "").split("\n")[0]}`);
    const errorLines = (task.errors || []).map((error) => `- ${error.message}`);
    const headline =
      executions.length === 0
        ? `任务失败：${task.title}`
        : errorLines.length
          ? `任务完成（部分失败）：${task.title}`
          : `任务完成：${task.title}`;
    return [
      headline,
      lines.length ? `并行结果:\n${lines.join("\n")}` : "未生成任何结果。",
      errorLines.length ? `失败项:\n${errorLines.join("\n")}` : ""
    ].join("\n");
  }
}

module.exports = { Orchestrator };
