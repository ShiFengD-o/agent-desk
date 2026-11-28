let snapshot = null;
let bridgeInfo = null;
let selectedWorkspaceId = null;
let selectedTaskId = null;
let selectedAgentId = null;
let selectedDispatchAgentIds = new Set();
let currentFileDir = ".";
let selectedFilePath = "";
let selectedFileContent = "";
let workspaceFiles = [];
let historyModalOpen = false;
let historySearch = "";
let historyWorkspaceFilter = "all";
let historySort = "updated-desc";
let historySelectedTaskId = null;
let historyDraftTitle = "";
let historyDraftPrompt = "";
let historyDraftAgentIds = [];
let historyDraftWorkspaceId = null;
let focusedStatusKey = null;
let settingsModalOpen = false;

const elements = {
  statusBar: document.getElementById("statusBar"),
  workspaceList: document.getElementById("workspaceList"),
  agentPickers: document.getElementById("agentPickers"),
  boardShell: document.getElementById("boardShell"),
  queueColumn: document.getElementById("queueColumn"),
  runningColumn: document.getElementById("runningColumn"),
  reviewColumn: document.getElementById("reviewColumn"),
  doneColumn: document.getElementById("doneColumn"),
  riskColumn: document.getElementById("riskColumn"),
  queueCount: document.getElementById("queueCount"),
  runningCount: document.getElementById("runningCount"),
  reviewCount: document.getElementById("reviewCount"),
  doneCount: document.getElementById("doneCount"),
  riskCount: document.getElementById("riskCount"),
  taskDetail: document.getElementById("taskDetail"),
  messageList: document.getElementById("messageList"),
  settingsPanel: document.getElementById("settingsPanel"),
  templatesPanel: document.getElementById("templatesPanel"),
  fileBrowser: document.getElementById("fileBrowser"),
  taskTitle: document.getElementById("taskTitle"),
  taskPrompt: document.getElementById("taskPrompt"),
  batchPrompt: document.getElementById("batchPrompt"),
  singleModeBtn: document.getElementById("singleModeBtn"),
  teamModeBtn: document.getElementById("teamModeBtn"),
  createTaskBtn: document.getElementById("createTaskBtn"),
  planTaskBtn: document.getElementById("planTaskBtn"),
  batchTaskBtn: document.getElementById("batchTaskBtn"),
  saveTemplateBtn: document.getElementById("saveTemplateBtn"),
  refreshBtn: document.getElementById("refreshBtn"),
  newWorkspaceBtn: document.getElementById("newWorkspaceBtn"),
  newWindowBtn: document.getElementById("newWindowBtn"),
  exportStateBtn: document.getElementById("exportStateBtn"),
  importStateBtn: document.getElementById("importStateBtn"),
  historyBtn: document.getElementById("historyBtn"),
  historyModal: document.getElementById("historyModal"),
  closeHistoryBtn: document.getElementById("closeHistoryBtn"),
  settingsFab: document.getElementById("settingsFab"),
  settingsModal: document.getElementById("settingsModal"),
  closeSettingsBtn: document.getElementById("closeSettingsBtn"),
  historySearchInput: document.getElementById("historySearchInput"),
  historyWorkspaceSelect: document.getElementById("historyWorkspaceSelect"),
  historySortSelect: document.getElementById("historySortSelect"),
  historyList: document.getElementById("historyList"),
  historyTaskMeta: document.getElementById("historyTaskMeta"),
  historyTaskTitle: document.getElementById("historyTaskTitle"),
  historyTaskPrompt: document.getElementById("historyTaskPrompt"),
  historySaveBtn: document.getElementById("historySaveBtn"),
  historyLoadBtn: document.getElementById("historyLoadBtn"),
  historyDispatchBtn: document.getElementById("historyDispatchBtn"),
  statusFocusModal: document.getElementById("statusFocusModal"),
  closeStatusFocusBtn: document.getElementById("closeStatusFocusBtn"),
  statusFocusTitle: document.getElementById("statusFocusTitle"),
  statusFocusMeta: document.getElementById("statusFocusMeta"),
  statusFocusCount: document.getElementById("statusFocusCount"),
  statusFocusList: document.getElementById("statusFocusList")
};

const STATUS_SECTIONS = [
  {
    key: "queued",
    label: "待处理",
    element: elements.queueColumn,
    countElement: elements.queueCount,
    statuses: ["queued"]
  },
  {
    key: "running",
    label: "进行中",
    element: elements.runningColumn,
    countElement: elements.runningCount,
    statuses: ["running"]
  },
  {
    key: "review",
    label: "审核中",
    element: elements.reviewColumn,
    countElement: elements.reviewCount,
    statuses: ["review"]
  },
  {
    key: "completed",
    label: "已完成",
    element: elements.doneColumn,
    countElement: elements.doneCount,
    statuses: ["completed"]
  },
  {
    key: "risk",
    label: "异常",
    element: elements.riskColumn,
    countElement: elements.riskCount,
    statuses: ["blocked", "failed", "cancelled"]
  }
];

function formatTime(iso) {
  return new Date(iso).toLocaleString("zh-CN", { hour12: false });
}

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function showToast(message, tone = "error") {
  let host = document.getElementById("toastHost");
  if (!host) {
    host = document.createElement("div");
    host.id = "toastHost";
    host.className = "toast-host";
    document.body.appendChild(host);
  }
  const toast = document.createElement("div");
  toast.className = "toast";
  if (tone) {
    toast.dataset.tone = tone;
  }
  toast.textContent = String(message || "发生未知错误");
  host.appendChild(toast);
  window.setTimeout(() => toast.remove(), 4200);
}

async function copyText(value) {
  try {
    await navigator.clipboard.writeText(String(value || ""));
    showToast("已复制", "success");
  } catch {
    showToast("复制失败");
  }
}

function getCurrentWorkspace() {
  return snapshot?.workspaces?.find((workspace) => workspace.id === selectedWorkspaceId) || snapshot?.workspaces?.[0] || null;
}

function getWorkspaceTasks() {
  const workspace = getCurrentWorkspace();
  return snapshot?.tasks?.filter((task) => task.workspaceId === workspace?.id) || [];
}

function getTaskById(taskId) {
  return snapshot?.tasks?.find((task) => task.id === taskId) || null;
}

function getAllTasks() {
  return snapshot?.tasks || [];
}

function getWorkspaceName(workspaceId) {
  return snapshot?.workspaces?.find((workspace) => workspace.id === workspaceId)?.name || "未命名工作区";
}

function getAgentNames(agentIds = []) {
  return agentIds
    .map((agentId) => snapshot?.agents?.find((agent) => agent.id === agentId)?.name)
    .filter(Boolean);
}

function getSelectedTask() {
  const tasks = getWorkspaceTasks();
  return tasks.find((task) => task.id === selectedTaskId) || tasks[0] || null;
}

function getHistorySelectedTask() {
  return getTaskById(historySelectedTaskId);
}

function getTaskChildren(taskId) {
  return (snapshot?.tasks || []).filter((task) => task.parentTaskId === taskId);
}

function getEnabledAgents() {
  return snapshot?.agents?.filter((agent) => agent.enabled) || [];
}

function getWorkflowMode() {
  return snapshot?.settings?.workflowMode === "single" ? "single" : "team";
}

function pickDefaultDispatchAgents() {
  const enabled = getEnabledAgents();
  const preferred = enabled.filter((agent) => agent.id !== "critic");
  return (preferred.length ? preferred : enabled).map((agent) => agent.id);
}

function syncSelectedAgent() {
  const enabledIds = new Set(getEnabledAgents().map((agent) => agent.id));
  if (!selectedAgentId || !enabledIds.has(selectedAgentId)) {
    selectedAgentId = getEnabledAgents()[0]?.id || snapshot?.agents?.[0]?.id || null;
  }
  const nextSelected = new Set();
  for (const agentId of selectedDispatchAgentIds) {
    if (enabledIds.has(agentId)) {
      nextSelected.add(agentId);
    }
  }
  if (!nextSelected.size) {
    pickDefaultDispatchAgents().forEach((agentId) => nextSelected.add(agentId));
  }
  selectedDispatchAgentIds = nextSelected;
}

function syncSelectedTask() {
  const tasks = getWorkspaceTasks();
  if (!tasks.length) {
    selectedTaskId = null;
    return;
  }
  if (!selectedTaskId || !tasks.some((task) => task.id === selectedTaskId)) {
    selectedTaskId = tasks[0].id;
  }
}

function getAgentProvider(agentId) {
  return snapshot?.agents?.find((agent) => agent.id === agentId)?.provider || {};
}

function getStatusLabel(status) {
  return (
    {
      queued: "待处理",
      running: "进行中",
      review: "审核中",
      completed: "已完成",
      blocked: "阻塞",
      failed: "失败",
      cancelled: "已取消"
    }[status] || status
  );
}

function getTaskProgress(task) {
  switch (task?.status) {
    case "queued":
      return 12;
    case "running":
      return 56;
    case "review":
      return 84;
    case "completed":
      return 100;
    case "blocked":
      return 28;
    case "failed":
    case "cancelled":
      return 100;
    default:
      return 10;
  }
}

function getStatusSections(tasks = getWorkspaceTasks()) {
  return STATUS_SECTIONS.map((section) => ({
    ...section,
    items: tasks.filter((task) => section.statuses.includes(task.status))
  }));
}

function summarizeTask(task) {
  const text = String(task.summary || task.prompt || "").trim();
  if (!text) {
    return "等待内容";
  }
  return text.split("\n").slice(0, 3).join("\n");
}

function buildStatusClass(status) {
  return `status-badge status-${escapeHtml(status)}`;
}

function renderStatusBar() {
  const tasks = getWorkspaceTasks();
  const counts = {
    total: tasks.length,
    running: tasks.filter((task) => task.status === "running").length,
    review: tasks.filter((task) => task.status === "review").length,
    done: tasks.filter((task) => task.status === "completed").length
  };
  elements.statusBar.innerHTML = [
    `工作区 ${escapeHtml(getCurrentWorkspace()?.name || "未命名")}`,
    `${getWorkflowMode() === "single" ? "单智能体" : "协作模式"}`,
    `任务 ${counts.total}`,
    `运行中 ${counts.running}`,
    `审核中 ${counts.review}`,
    `已完成 ${counts.done}`
  ]
    .map((item) => `<div class="status-pill">${escapeHtml(item)}</div>`)
    .join("");
}

function renderModeSwitch() {
  const mode = getWorkflowMode();
  elements.singleModeBtn.classList.toggle("active", mode === "single");
  elements.teamModeBtn.classList.toggle("active", mode === "team");
}

function renderWorkspaces() {
  const currentId = getCurrentWorkspace()?.id;
  elements.workspaceList.innerHTML = (snapshot?.workspaces || [])
    .map(
      (workspace) => `
        <button class="workspace-card ${currentId === workspace.id ? "active" : ""}" data-workspace="${workspace.id}">
          <div class="task-title">${escapeHtml(workspace.name)}</div>
          <div class="meta-text">${workspace.taskIds.length} 个任务</div>
        </button>
      `
    )
    .join("");
}

function renderAgentPickers() {
  const mode = getWorkflowMode();
  elements.agentPickers.innerHTML = (snapshot?.agents || [])
    .map((agent) => {
      const active =
        mode === "single" ? selectedAgentId === agent.id : selectedDispatchAgentIds.has(agent.id);
      const inactive = agent.enabled ? "" : "disabled";
      return `
        <button class="agent-chip ${active ? "active" : ""}" data-agent-id="${agent.id}" ${inactive}>
          ${escapeHtml(agent.name)}
        </button>
      `;
    })
    .join("");
}

function buildTaskCard(task) {
  const agentNames = (task.agentIds || [])
    .map((agentId) => snapshot?.agents?.find((agent) => agent.id === agentId)?.name)
    .filter(Boolean)
    .join(" · ");
  return `
    <article class="task-card ${selectedTaskId === task.id ? "active" : ""}" data-task-id="${task.id}">
      <div class="task-top">
        <div class="task-title">${escapeHtml(task.title)}</div>
        <span class="${buildStatusClass(task.status)}">${escapeHtml(getStatusLabel(task.status))}</span>
      </div>
      <div class="task-subtitle">${escapeHtml(agentNames || "未分配")} · ${escapeHtml(task.taskType || "manual")}</div>
      <div class="progress-track"><span style="width:${getTaskProgress(task)}%"></span></div>
      <pre>${escapeHtml(summarizeTask(task))}</pre>
      <div class="task-meta">
        <span class="meta-text">${formatTime(task.updatedAt || task.createdAt)}</span>
      </div>
    </article>
  `;
}

function buildStatusPreviewCard(task, statusKey) {
  const agentNames = getAgentNames(task.agentIds).join(" · ");
  return `
    <button class="status-preview-card ${selectedTaskId === task.id ? "active" : ""}" data-status-task-id="${task.id}" data-status-open="${statusKey}">
      <div class="status-box-top">
        <div class="status-preview-title">${escapeHtml(task.title)}</div>
        <span class="meta-text">${formatTime(task.updatedAt || task.createdAt)}</span>
      </div>
      <div class="task-subtitle">${escapeHtml(agentNames || "未分配")}</div>
      <pre>${escapeHtml(summarizeTask(task))}</pre>
    </button>
  `;
}

function renderTaskColumns() {
  getStatusSections().forEach(({ key, element, countElement, items }) => {
    if (countElement) {
      countElement.textContent = String(items.length);
    }
    element.innerHTML = items.length
      ? [
          items.slice(0, 3).map((task) => buildStatusPreviewCard(task, key)).join(""),
          items.length > 3 ? `<div class="status-preview-more">还有 ${items.length - 3} 项，点击查看全部</div>` : ""
        ].join("")
      : `<div class="status-box-empty">空</div>`;
  });
}

function renderStatusFocusModal() {
  if (!elements.statusFocusModal) {
    return;
  }

  const section = getStatusSections().find((item) => item.key === focusedStatusKey) || null;
  elements.statusFocusModal.hidden = !section;
  if (!section) {
    return;
  }

  const workspaceName = getCurrentWorkspace()?.name || "未命名工作区";
  elements.statusFocusTitle.textContent = section.label;
  elements.statusFocusCount.textContent = String(section.items.length);
  elements.statusFocusMeta.textContent = `${workspaceName} · ${section.items.length ? "点击任务可在右侧查看详情" : "当前没有任务"}`;
  elements.statusFocusList.innerHTML = section.items.length
    ? section.items.map(buildTaskCard).join("")
    : `<div class="empty-state">当前状态下没有任务</div>`;
}

function renderSettingsModal() {
  if (!elements.settingsModal || !elements.settingsFab) {
    return;
  }
  elements.settingsModal.hidden = !settingsModalOpen;
  elements.settingsFab.classList.toggle("active", settingsModalOpen);
  elements.settingsFab.setAttribute("aria-expanded", settingsModalOpen ? "true" : "false");
}

function sortHistoryTasks(tasks) {
  const items = tasks.slice();
  if (historySort === "created-desc") {
    return items.sort((left, right) => new Date(right.createdAt || 0) - new Date(left.createdAt || 0));
  }
  if (historySort === "title-asc") {
    return items.sort((left, right) => String(left.title || "").localeCompare(String(right.title || ""), "zh-CN"));
  }
  return items.sort((left, right) => new Date(right.updatedAt || right.createdAt || 0) - new Date(left.updatedAt || left.createdAt || 0));
}

function getFilteredHistoryTasks() {
  const query = historySearch.trim().toLowerCase();
  const workspaceFilter = historyWorkspaceFilter;
  const tasks = getAllTasks().filter((task) => {
    if (workspaceFilter !== "all" && task.workspaceId !== workspaceFilter) {
      return false;
    }
    if (!query) {
      return true;
    }
    const haystack = [task.title, task.prompt, task.summary, getWorkspaceName(task.workspaceId), getStatusLabel(task.status)]
      .filter(Boolean)
      .join("\n")
      .toLowerCase();
    return haystack.includes(query);
  });
  return sortHistoryTasks(tasks);
}

function primeHistorySelection() {
  const tasks = getFilteredHistoryTasks();
  if (!tasks.length) {
    historySelectedTaskId = null;
    historyDraftTitle = "";
    historyDraftPrompt = "";
    historyDraftAgentIds = [];
    historyDraftWorkspaceId = null;
    return;
  }
  const selected = tasks.find((task) => task.id === historySelectedTaskId) || tasks[0];
  historySelectedTaskId = selected.id;
  if (!historyDraftTitle && !historyDraftPrompt) {
    historyDraftTitle = selected.title || "";
    historyDraftPrompt = selected.prompt || "";
    historyDraftAgentIds = Array.isArray(selected.agentIds) ? selected.agentIds.slice() : [];
    historyDraftWorkspaceId = selected.workspaceId || null;
  }
}

function selectHistoryTask(taskId) {
  const task = getTaskById(taskId);
  if (!task) {
    return;
  }
  historySelectedTaskId = task.id;
  historyDraftTitle = task.title || "";
  historyDraftPrompt = task.prompt || "";
  historyDraftAgentIds = Array.isArray(task.agentIds) ? task.agentIds.slice() : [];
  historyDraftWorkspaceId = task.workspaceId || null;
}

function loadTaskIntoComposer(task, overrides = {}) {
  if (!task) {
    return;
  }
  const title = overrides.title ?? task.title ?? "";
  const prompt = overrides.prompt ?? task.prompt ?? "";
  const workspaceId = overrides.workspaceId ?? task.workspaceId ?? selectedWorkspaceId;
  const agentIds = Array.isArray(overrides.agentIds) ? overrides.agentIds.filter(Boolean) : Array.isArray(task.agentIds) ? task.agentIds.filter(Boolean) : [];
  elements.taskTitle.value = title;
  elements.taskPrompt.value = prompt;
  selectedWorkspaceId = workspaceId || selectedWorkspaceId;
  selectedTaskId = task.id;
  if (getWorkflowMode() === "single") {
    selectedAgentId = agentIds[0] || selectedAgentId;
  } else {
    selectedDispatchAgentIds = new Set(agentIds.length ? agentIds : pickDefaultDispatchAgents());
  }
  render();
}

function renderHistoryModal() {
  if (!elements.historyModal) {
    return;
  }

  elements.historyModal.hidden = !historyModalOpen;
  if (elements.historyBtn) {
    elements.historyBtn.classList.toggle("active", historyModalOpen);
    elements.historyBtn.setAttribute("aria-expanded", historyModalOpen ? "true" : "false");
    elements.historyBtn.textContent = historyModalOpen ? "收起历史" : "历史任务";
  }
  if (!historyModalOpen) {
    return;
  }

  const workspaceOptions = [
    `<option value="all" ${historyWorkspaceFilter === "all" ? "selected" : ""}>全部工作区</option>`,
    ...(snapshot?.workspaces || []).map(
      (workspace) => `<option value="${workspace.id}" ${historyWorkspaceFilter === workspace.id ? "selected" : ""}>${escapeHtml(workspace.name)}</option>`
    )
  ];
  elements.historyWorkspaceSelect.innerHTML = workspaceOptions.join("");
  elements.historySortSelect.value = historySort;
  elements.historySearchInput.value = historySearch;

  const tasks = getFilteredHistoryTasks();
  if (!tasks.some((task) => task.id === historySelectedTaskId)) {
    historyDraftTitle = "";
    historyDraftPrompt = "";
    historyDraftAgentIds = [];
    historyDraftWorkspaceId = null;
  }
  primeHistorySelection();

  const selected = getHistorySelectedTask();
  elements.historyList.innerHTML = tasks.length
    ? tasks
        .map((task) => {
          const agentNames = getAgentNames(task.agentIds).join(" · ");
          return `
            <button class="history-card ${task.id === historySelectedTaskId ? "active" : ""}" data-history-task-id="${task.id}">
              <div class="task-top">
                <div class="task-title">${escapeHtml(task.title)}</div>
                <span class="${buildStatusClass(task.status)}">${escapeHtml(getStatusLabel(task.status))}</span>
              </div>
              <div class="task-subtitle">${escapeHtml(getWorkspaceName(task.workspaceId))}</div>
              <pre>${escapeHtml(summarizeTask(task))}</pre>
              <div class="task-meta">
                <span class="meta-text">${formatTime(task.updatedAt || task.createdAt)}</span>
                <span class="meta-text">${escapeHtml(agentNames || "未分配")}</span>
              </div>
            </button>
          `;
        })
        .join("")
    : `<div class="empty-state">没有找到历史任务</div>`;

  elements.historyTaskTitle.value = historyDraftTitle;
  elements.historyTaskPrompt.value = historyDraftPrompt;

  if (!selected) {
    elements.historyTaskMeta.innerHTML = `<div class="empty-state">先从左侧选择一个任务</div>`;
    return;
  }

  const agentNames = getAgentNames(historyDraftAgentIds.length ? historyDraftAgentIds : selected.agentIds).join(" · ");
  elements.historyTaskMeta.innerHTML = [
    `<span class="${buildStatusClass(selected.status)}">${escapeHtml(getStatusLabel(selected.status))}</span>`,
    `<span class="meta-text">${escapeHtml(getWorkspaceName(selected.workspaceId))}</span>`,
    `<span class="meta-text">${formatTime(selected.updatedAt || selected.createdAt)}</span>`,
    `<span class="meta-text">${escapeHtml(agentNames || "未分配")}</span>`
  ].join("");
}

function renderSettings() {
  const settings = snapshot?.settings || {};
  const ccSwitch = settings.integrations?.ccSwitch;

  const agentCards = (snapshot?.agents || [])
    .map((agent) => {
      const liveBound = agent.provider?.source === "cc-switch";
      return `
        <div class="setting-card">
          <div class="settings-row">
            <div>
              <div class="task-title">${escapeHtml(agent.name)}</div>
              <div class="meta-text">${escapeHtml(agent.role)}</div>
            </div>
            <label class="meta-text">
              <input type="checkbox" data-agent-enabled="${agent.id}" ${agent.enabled ? "checked" : ""} />
              启用
            </label>
          </div>
          <div class="setting-group">
            <div class="settings-label">Provider</div>
            <select data-provider-type="${agent.id}" ${liveBound ? "disabled" : ""}>
              <option value="mock" ${agent.provider.type === "mock" ? "selected" : ""}>mock</option>
              <option value="openai-compatible" ${agent.provider.type === "openai-compatible" ? "selected" : ""}>openai-compatible</option>
              <option value="anthropic-compatible" ${agent.provider.type === "anthropic-compatible" ? "selected" : ""}>anthropic-compatible</option>
              <option value="openai-responses" ${agent.provider.type === "openai-responses" ? "selected" : ""}>openai-responses</option>
            </select>
            <input class="input" data-provider-base="${agent.id}" value="${escapeHtml(agent.provider.baseUrl || "")}" placeholder="Base URL" ${liveBound ? "disabled" : ""} />
            <input class="input" data-provider-model="${agent.id}" value="${escapeHtml(agent.provider.model || "")}" placeholder="Model" ${liveBound ? "disabled" : ""} />
            <input class="input" type="password" data-provider-key="${agent.id}" value="" placeholder="${liveBound ? "由 cc-switch 接管" : "API Key"}" ${liveBound ? "disabled" : ""} />
            <input class="input" type="number" min="5000" max="600000" step="1000" data-provider-timeout="${agent.id}" value="${escapeHtml(agent.provider.timeoutMs || 120000)}" ${liveBound ? "disabled" : ""} />
          </div>
        </div>
      `;
    })
    .join("");

  elements.settingsPanel.innerHTML = `
    <div class="setting-card">
      <div class="settings-row">
        <span class="settings-label">路由</span>
        <select id="providerRoutingSelect">
          <option value="per-agent" ${settings.providerRouting === "per-agent" ? "selected" : ""}>按任务</option>
          <option value="coordinator-first" ${settings.providerRouting === "coordinator-first" ? "selected" : ""}>协调优先</option>
          <option value="broadcast" ${settings.providerRouting === "broadcast" ? "selected" : ""}>广播</option>
        </select>
      </div>
      <div class="settings-row">
        <span class="settings-label">主题</span>
        <select id="themeSelect">
          <option value="obsidian" ${settings.theme === "obsidian" ? "selected" : ""}>Studio</option>
          <option value="midnight" ${settings.theme === "midnight" ? "selected" : ""}>Graphite</option>
        </select>
      </div>
      <div class="settings-row">
        <span class="settings-label">自动广播</span>
        <label class="meta-text">
          <input id="autoBroadcastToggle" type="checkbox" ${settings.autoBroadcast ? "checked" : ""} />
          开启
        </label>
      </div>
    </div>
    <details class="settings-detail">
      <summary>集成</summary>
      <div class="setting-group">
        <div class="meta-text">${ccSwitch?.connected ? "cc-switch 已连接" : "cc-switch 未连接"}</div>
        <div class="meta-text">${escapeHtml(ccSwitch?.homeDir || "本地配置")}</div>
        <button class="ghost" id="syncProvidersBtn">同步</button>
      </div>
    </details>
    <details class="settings-detail">
      <summary>桥接</summary>
      <div class="setting-group">
        <div class="meta-text">${escapeHtml(bridgeInfo?.bridgeUrl || "http://127.0.0.1:17821")}</div>
        <div class="compose-actions">
          <button class="ghost" data-copy="claude">复制命令</button>
          <button class="ghost" data-copy="json">复制 JSON</button>
        </div>
      </div>
    </details>
    <details class="settings-detail">
      <summary>智能体</summary>
      <div class="stack">${agentCards}</div>
    </details>
  `;
}

function renderTemplates() {
  const templates = snapshot?.templates || [];
  elements.templatesPanel.innerHTML = templates.length
    ? templates
        .map(
          (template) => `
            <div class="template-card">
              <div class="task-title">${escapeHtml(template.name)}</div>
              <div class="meta-text">${template.agentIds.length} 个对象</div>
              <div class="compose-actions">
                <button class="ghost" data-template-action="load" data-template-id="${template.id}">使用</button>
                <button class="ghost" data-template-action="delete" data-template-id="${template.id}">删除</button>
              </div>
            </div>
          `
        )
        .join("")
    : `<div class="empty-state">暂无模板</div>`;
}

function getWorkspaceFileBase() {
  return currentFileDir || ".";
}

function normalizeRelativePath(relativePath) {
  const raw = String(relativePath || "").replaceAll("\\", "/").trim();
  if (!raw || raw === ".") {
    return ".";
  }
  const parts = raw.split("/").filter(Boolean);
  const next = [];
  for (const part of parts) {
    if (part === ".") continue;
    if (part === "..") {
      next.pop();
      continue;
    }
    next.push(part);
  }
  return next.length ? next.join("/") : ".";
}

function parentRelativePath(relativePath) {
  const normalized = normalizeRelativePath(relativePath);
  if (normalized === ".") {
    return ".";
  }
  const parts = normalized.split("/");
  parts.pop();
  return parts.length ? parts.join("/") : ".";
}

function joinRelativePath(baseDir, childName) {
  const base = normalizeRelativePath(baseDir);
  const child = String(childName || "").replaceAll("\\", "/").trim();
  return normalizeRelativePath(base === "." ? child : `${base}/${child}`);
}

function renderFiles() {
  const editorPath = selectedFilePath || joinRelativePath(currentFileDir, "new_file.txt");
  elements.fileBrowser.innerHTML = `
    <div class="file-toolbar">
      <button class="ghost" data-file-action="up" ${currentFileDir === "." ? "disabled" : ""}>上级</button>
      <button class="ghost" data-file-action="new">新建</button>
      <button class="ghost" data-file-action="refresh">刷新</button>
    </div>
    <div class="meta-text">${escapeHtml(getWorkspaceFileBase())}</div>
    <div class="file-list">
      ${
        workspaceFiles.length
          ? workspaceFiles
              .map(
                (entry) => `
                  <button class="file-entry ${selectedFilePath === entry.path ? "active" : ""}" data-file-entry="${escapeHtml(entry.path)}" data-file-type="${entry.type}">
                    <div class="task-title">${escapeHtml(entry.name)}</div>
                    <div class="meta-text">${escapeHtml(entry.type)}</div>
                  </button>
                `
              )
              .join("")
          : `<div class="empty-state">空目录</div>`
      }
    </div>
    <div class="file-editor">
      <input class="input" id="filePathInput" value="${escapeHtml(editorPath)}" placeholder="relative/path.txt" />
      <textarea class="textarea" id="fileContentInput" rows="6" placeholder="内容">${escapeHtml(selectedFileContent || "")}</textarea>
      <button class="ghost" data-file-action="save">保存</button>
    </div>
  `;
}

async function refreshFiles() {
  workspaceFiles = await window.agentDesk.listWorkspaceFiles(getWorkspaceFileBase());
  renderFiles();
}

function buildResultBlocks(results) {
  if (!results?.length) {
    return `<div class="empty-state">暂无结果</div>`;
  }
  return results
    .map(
      (result) => `
        <div class="detail-block">
          <div class="task-title">${escapeHtml(result.agentName)}</div>
          <pre>${escapeHtml(result.text || "")}</pre>
        </div>
      `
    )
    .join("");
}

function buildSimpleList(tasks) {
  if (!tasks.length) {
    return `<div class="empty-state">空</div>`;
  }
  return tasks
    .map(
      (task) => `
        <div class="detail-block">
          <div class="task-top">
            <div class="task-title">${escapeHtml(task.title)}</div>
            <button class="ghost" data-task-action="open" data-task-id="${task.id}">打开</button>
          </div>
          <div class="meta-text">${escapeHtml(getStatusLabel(task.status))}</div>
        </div>
      `
    )
    .join("");
}

function renderTaskDetail() {
  const task = getSelectedTask();
  if (!task) {
    elements.taskDetail.innerHTML = `<div class="empty-state">还没有任务</div>`;
    return;
  }

  const dependencies = (task.dependencyTaskIds || []).map(getTaskById).filter(Boolean);
  const children = getTaskChildren(task.id);
  const reviewTask = task.reviewTaskId ? getTaskById(task.reviewTaskId) : null;
  const canRequestReview = task.taskType !== "review" && task.status === "completed";
  const canApprove = task.status === "review" && reviewTask?.status === "completed";
  const canOpenParent = task.taskType === "review" && task.parentTaskId;

  elements.taskDetail.innerHTML = `
    <div class="detail-card">
      <div class="detail-head">
        <div>
          <div class="detail-title">${escapeHtml(task.title)}</div>
          <div class="task-meta">
            <span class="${buildStatusClass(task.status)}">${escapeHtml(getStatusLabel(task.status))}</span>
            <span class="meta-text">${formatTime(task.updatedAt || task.createdAt)}</span>
          </div>
        </div>
      </div>

      <div class="detail-actions">
        ${canRequestReview ? `<button class="task-action" data-task-action="request-review" data-task-id="${task.id}">申请审核</button>` : ""}
        ${canApprove ? `<button class="task-action" data-task-action="approve" data-task-id="${task.id}">审核通过</button>` : ""}
        ${reviewTask ? `<button class="task-action" data-task-action="open" data-task-id="${reviewTask.id}">打开审核</button>` : ""}
        ${canOpenParent ? `<button class="task-action" data-task-action="open" data-task-id="${task.parentTaskId}">打开原任务</button>` : ""}
        <button class="task-action" data-task-action="compose" data-task-id="${task.id}">载入编辑器</button>
        <button class="task-action" data-task-action="retry" data-task-id="${task.id}">重跑</button>
        <button class="task-action" data-task-action="cancel" data-task-id="${task.id}">取消</button>
      </div>

      <div class="detail-block">
        <div class="settings-label">说明</div>
        <pre>${escapeHtml(task.prompt || "")}</pre>
      </div>

      <div class="detail-block">
        <div class="settings-label">摘要</div>
        <pre>${escapeHtml(task.summary || "暂无")}</pre>
      </div>

      ${
        task.reviewSummary
          ? `
            <div class="detail-block">
              <div class="settings-label">审核结果</div>
              <pre>${escapeHtml(task.reviewSummary)}</pre>
            </div>
          `
          : ""
      }

      <div class="detail-block">
        <div class="settings-label">结果</div>
        ${buildResultBlocks(task.results || [])}
      </div>

      <div class="detail-block">
        <div class="settings-label">依赖</div>
        ${buildSimpleList(dependencies)}
      </div>

      <div class="detail-block">
        <div class="settings-label">子任务</div>
        ${buildSimpleList(children)}
      </div>
    </div>
  `;
}

function renderMessages() {
  const workspace = getCurrentWorkspace();
  const messages = (snapshot?.messages || []).filter((item) => item.workspaceId === workspace?.id).slice(0, 24);
  elements.messageList.innerHTML = messages.length
    ? messages
        .map(
          (message) => `
            <div class="message-card ${escapeHtml(message.type)}">
              <div class="task-top">
                <div class="task-title">${escapeHtml(message.agentName || message.type)}</div>
                <div class="meta-text">${formatTime(message.createdAt)}</div>
              </div>
              <pre>${escapeHtml(message.text || "")}</pre>
            </div>
          `
        )
        .join("")
    : `<div class="empty-state">暂无动态</div>`;
}

function render() {
  if (!snapshot) {
    return;
  }
  document.body.dataset.theme = snapshot.settings?.theme || "obsidian";
  if (!selectedWorkspaceId && snapshot.workspaces?.length) {
    selectedWorkspaceId = snapshot.workspaces[0].id;
  }
  syncSelectedAgent();
  syncSelectedTask();
  renderStatusBar();
  renderModeSwitch();
  renderWorkspaces();
  renderAgentPickers();
  renderTaskColumns();
  renderStatusFocusModal();
  renderTaskDetail();
  renderMessages();
  renderSettings();
  renderSettingsModal();
  renderTemplates();
  renderFiles();
  renderHistoryModal();
}

function getComposerAgentIds() {
  if (getWorkflowMode() === "single") {
    return selectedAgentId ? [selectedAgentId] : [];
  }
  return Array.from(selectedDispatchAgentIds);
}

function parseBatchTasks(text) {
  return String(text || "")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line, index) => {
      const parts = line.split("|");
      if (parts.length >= 2) {
        return { title: parts[0].trim() || `批量任务 ${index + 1}`, prompt: parts.slice(1).join("|").trim() };
      }
      return { title: `批量任务 ${index + 1}`, prompt: line };
    })
    .filter((item) => item.prompt);
}

async function refresh() {
  snapshot = await window.agentDesk.getSnapshot();
  bridgeInfo = await window.agentDesk.getBridgeInfo();
  if (!selectedWorkspaceId && snapshot.workspaces?.[0]) {
    selectedWorkspaceId = snapshot.workspaces[0].id;
  }
  await refreshFiles();
  render();
}

async function handleTaskAction(action, taskId) {
  const task = getTaskById(taskId);
  if (!task) {
    return;
  }
  if (action === "open") {
    selectedTaskId = task.id;
    render();
    return;
  }
  if (action === "retry") {
    const nextTask = await window.agentDesk.retryTask(task.id);
    selectedTaskId = nextTask.id;
    await refresh();
    return;
  }
  if (action === "compose") {
    loadTaskIntoComposer(task);
    showToast("已载入主编辑器", "success");
    return;
  }
  if (action === "cancel") {
    await window.agentDesk.cancelTask(task.id);
    await refresh();
    selectedTaskId = task.id;
    return;
  }
  if (action === "request-review") {
    const reviewTask = await window.agentDesk.requestReview({ taskId: task.id });
    selectedTaskId = reviewTask.id;
    await refresh();
    return;
  }
  if (action === "approve") {
    await window.agentDesk.approveTask(task.id);
    await refresh();
  }
}

function openHistoryModal() {
  historyModalOpen = true;
  if (!historySelectedTaskId) {
    const task = getFilteredHistoryTasks()[0] || getAllTasks()[0];
    if (task) {
      selectHistoryTask(task.id);
    }
  } else {
    const task = getHistorySelectedTask();
    if (task) {
      selectHistoryTask(task.id);
    }
  }
  render();
}

function closeHistoryModal() {
  historyModalOpen = false;
  render();
}

function toggleHistoryModal() {
  if (historyModalOpen) {
    closeHistoryModal();
    return;
  }
  openHistoryModal();
}

function openStatusFocus(statusKey, taskId = null) {
  if (!STATUS_SECTIONS.some((section) => section.key === statusKey)) {
    return;
  }
  focusedStatusKey = statusKey;
  if (taskId && getTaskById(taskId)) {
    selectedTaskId = taskId;
  }
  render();
}

function closeStatusFocus() {
  focusedStatusKey = null;
  render();
}

function openSettingsModal() {
  settingsModalOpen = true;
  render();
}

function closeSettingsModal() {
  settingsModalOpen = false;
  render();
}

function toggleSettingsModal() {
  settingsModalOpen = !settingsModalOpen;
  render();
}

async function saveHistoryTask() {
  const task = getHistorySelectedTask();
  if (!task) {
    showToast("请先选择一个历史任务");
    return;
  }
  const title = (elements.historyTaskTitle.value || "").trim();
  const prompt = (elements.historyTaskPrompt.value || "").trim();
  const updates = {
    title: title || task.title,
    prompt
  };
  await window.agentDesk.updateTask({
    taskId: task.id,
    updates
  });
  historyDraftTitle = updates.title;
  historyDraftPrompt = updates.prompt;
  await refresh();
  showToast("历史任务已保存", "success");
}

async function dispatchHistoryTask() {
  const task = getHistorySelectedTask();
  if (!task) {
    showToast("请先选择一个历史任务");
    return;
  }
  const workspaceId = historyDraftWorkspaceId || task.workspaceId || getCurrentWorkspace()?.id;
  const title = (elements.historyTaskTitle.value || "").trim() || task.title;
  const prompt = (elements.historyTaskPrompt.value || "").trim();
  if (!prompt) {
    showToast("任务说明不能为空");
    return;
  }
  const created = await window.agentDesk.createTask({
    workspaceId,
    title,
    prompt,
    agentIds: historyDraftAgentIds.length ? historyDraftAgentIds : task.agentIds,
    sourceTaskId: task.id
  });
  selectedWorkspaceId = workspaceId;
  selectedTaskId = created.id;
  historyModalOpen = false;
  await refresh();
  showToast("已从历史任务重新派发", "success");
}

function bindHistoryDraftInputs() {
  historyDraftTitle = elements.historyTaskTitle.value;
  historyDraftPrompt = elements.historyTaskPrompt.value;
}

function setupEvents() {
  elements.workspaceList.addEventListener("click", async (event) => {
    const button = event.target.closest("[data-workspace]");
    if (!button) return;
    selectedWorkspaceId = button.dataset.workspace;
    selectedTaskId = null;
    currentFileDir = ".";
    selectedFilePath = "";
    selectedFileContent = "";
    await refreshFiles();
    render();
  });

  elements.agentPickers.addEventListener("click", (event) => {
    const button = event.target.closest("[data-agent-id]");
    if (!button) return;
    const agentId = button.dataset.agentId;
    if (getWorkflowMode() === "single") {
      selectedAgentId = agentId;
    } else if (selectedDispatchAgentIds.has(agentId)) {
      if (selectedDispatchAgentIds.size > 1) {
        selectedDispatchAgentIds.delete(agentId);
      }
    } else {
      selectedDispatchAgentIds.add(agentId);
    }
    renderAgentPickers();
    renderStatusBar();
  });

  elements.singleModeBtn.addEventListener("click", async () => {
    await window.agentDesk.updateSettings({ workflowMode: "single" });
    await refresh();
  });

  elements.teamModeBtn.addEventListener("click", async () => {
    await window.agentDesk.updateSettings({ workflowMode: "team" });
    await refresh();
  });

  elements.boardShell.addEventListener("click", (event) => {
    const previewCard = event.target.closest("[data-status-task-id]");
    if (previewCard) {
      openStatusFocus(previewCard.dataset.statusOpen, previewCard.dataset.statusTaskId);
      return;
    }

    const statusCard = event.target.closest("[data-status-open]");
    if (statusCard) {
      openStatusFocus(statusCard.dataset.statusOpen);
    }
  });

  elements.statusFocusList.addEventListener("click", (event) => {
    const card = event.target.closest("[data-task-id]");
    if (!card) return;
    selectedTaskId = card.dataset.taskId;
    render();
  });

  elements.taskDetail.addEventListener("click", async (event) => {
    const button = event.target.closest("[data-task-action]");
    if (!button) return;
    await handleTaskAction(button.dataset.taskAction, button.dataset.taskId);
  });

  elements.settingsPanel.addEventListener("click", async (event) => {
    if (event.target.closest("#syncProvidersBtn")) {
      await window.agentDesk.syncProviders();
      await refresh();
      return;
    }
    const copyButton = event.target.closest("[data-copy]");
    if (copyButton) {
      const text = copyButton.dataset.copy === "json" ? bridgeInfo?.mcpJson : bridgeInfo?.claudeAddCommand;
      await copyText(text);
    }
  });

  elements.settingsPanel.addEventListener("change", async (event) => {
    if (event.target.id === "providerRoutingSelect") {
      await window.agentDesk.updateSettings({ providerRouting: event.target.value });
      await refresh();
      return;
    }
    if (event.target.id === "themeSelect") {
      await window.agentDesk.updateSettings({ theme: event.target.value });
      await refresh();
      return;
    }
    if (event.target.id === "autoBroadcastToggle") {
      await window.agentDesk.updateSettings({ autoBroadcast: event.target.checked });
      await refresh();
      return;
    }

    const checkbox = event.target.closest("[data-agent-enabled]");
    if (checkbox) {
      await window.agentDesk.updateAgent({
        id: checkbox.dataset.agentEnabled,
        updates: { enabled: checkbox.checked }
      });
      await refresh();
      return;
    }

    const select = event.target.closest("[data-provider-type]");
    if (select) {
      await window.agentDesk.updateAgent({
        id: select.dataset.providerType,
        updates: {
          provider: {
            ...getAgentProvider(select.dataset.providerType),
            type: select.value
          }
        }
      });
      await refresh();
      return;
    }

    const fieldMap = [
      ["[data-provider-base]", "providerBase", "baseUrl"],
      ["[data-provider-model]", "providerModel", "model"],
      ["[data-provider-key]", "providerKey", "apiKey"],
      ["[data-provider-timeout]", "providerTimeout", "timeoutMs"]
    ];

    for (const [selector, datasetKey, property] of fieldMap) {
      const field = event.target.closest(selector);
      if (!field) continue;
      const agentId = field.dataset[datasetKey];
      const value = property === "timeoutMs" ? Math.min(600000, Math.max(5000, Number(field.value) || 120000)) : field.value;
      await window.agentDesk.updateAgent({
        id: agentId,
        updates: {
          provider: {
            ...getAgentProvider(agentId),
            [property]: value
          }
        }
      });
      await refresh();
      return;
    }
  });

  elements.templatesPanel.addEventListener("click", async (event) => {
    const button = event.target.closest("[data-template-action]");
    if (!button) return;
    const template = (snapshot?.templates || []).find((item) => item.id === button.dataset.templateId);
    if (!template) return;
    if (button.dataset.templateAction === "load") {
      elements.taskTitle.value = template.title || elements.taskTitle.value;
      elements.taskPrompt.value = template.prompt || "";
      selectedAgentId = template.agentIds?.[0] || selectedAgentId;
      selectedDispatchAgentIds = new Set(template.agentIds?.length ? template.agentIds : pickDefaultDispatchAgents());
      render();
      return;
    }
    if (button.dataset.templateAction === "delete") {
      await window.agentDesk.deleteTemplate(template.id);
      await refresh();
    }
  });

  elements.fileBrowser.addEventListener("click", async (event) => {
    const action = event.target.closest("[data-file-action]");
    if (action) {
      const fileAction = action.dataset.fileAction;
      if (fileAction === "up") {
        currentFileDir = parentRelativePath(currentFileDir);
        selectedFilePath = "";
        selectedFileContent = "";
        await refreshFiles();
        return;
      }
      if (fileAction === "new") {
        selectedFilePath = joinRelativePath(currentFileDir, "new_file.txt");
        selectedFileContent = "";
        renderFiles();
        return;
      }
      if (fileAction === "refresh") {
        await refreshFiles();
        return;
      }
      if (fileAction === "save") {
        const pathInput = elements.fileBrowser.querySelector("#filePathInput");
        const contentInput = elements.fileBrowser.querySelector("#fileContentInput");
        const targetPath = normalizeRelativePath((pathInput?.value || selectedFilePath || "").trim());
        if (!targetPath || targetPath === ".") {
          showToast("文件路径不能为空");
          return;
        }
        await window.agentDesk.writeWorkspaceFile({ path: targetPath, content: contentInput?.value || "" });
        selectedFilePath = targetPath;
        selectedFileContent = contentInput?.value || "";
        currentFileDir = parentRelativePath(targetPath);
        await refreshFiles();
      }
      return;
    }

    const entry = event.target.closest("[data-file-entry]");
    if (!entry) return;
    if (entry.dataset.fileType === "dir") {
      currentFileDir = normalizeRelativePath(entry.dataset.fileEntry);
      selectedFilePath = "";
      selectedFileContent = "";
      await refreshFiles();
      return;
    }
    selectedFilePath = normalizeRelativePath(entry.dataset.fileEntry);
    currentFileDir = parentRelativePath(selectedFilePath);
    selectedFileContent = await window.agentDesk.readWorkspaceFile(entry.dataset.fileEntry);
    renderFiles();
  });

  elements.createTaskBtn.addEventListener("click", async () => {
    const workspace = getCurrentWorkspace();
    if (!workspace) return;
    const task = await window.agentDesk.createTask({
      workspaceId: workspace.id,
      title: elements.taskTitle.value.trim() || "新任务",
      prompt: elements.taskPrompt.value.trim(),
      agentIds: getComposerAgentIds()
    });
    selectedTaskId = task.id;
    elements.taskPrompt.value = "";
    await refresh();
  });

  elements.planTaskBtn.addEventListener("click", async () => {
    const workspace = getCurrentWorkspace();
    if (!workspace) return;
    const task = await window.agentDesk.createPlannedTask({
      workspaceId: workspace.id,
      title: elements.taskTitle.value.trim() || "规划任务",
      prompt: elements.taskPrompt.value.trim()
    });
    selectedTaskId = task.id;
    elements.taskPrompt.value = "";
    await refresh();
  });

  elements.batchTaskBtn.addEventListener("click", async () => {
    const workspace = getCurrentWorkspace();
    if (!workspace) return;
    const items = parseBatchTasks(elements.batchPrompt.value);
    if (!items.length) {
      showToast("没有可派发的批量任务");
      return;
    }
    const tasks = await window.agentDesk.createTasks({
      workspaceId: workspace.id,
      items: items.map((item) => ({ ...item, agentIds: getComposerAgentIds() }))
    });
    selectedTaskId = tasks[0]?.id || selectedTaskId;
    elements.batchPrompt.value = "";
    await refresh();
  });

  elements.saveTemplateBtn.addEventListener("click", async () => {
    const workspace = getCurrentWorkspace();
    if (!workspace) return;
    await window.agentDesk.addTemplate({
      name: elements.taskTitle.value.trim() || "模板",
      title: elements.taskTitle.value.trim() || "模板",
      prompt: elements.taskPrompt.value.trim(),
      agentIds: getComposerAgentIds()
    });
    await refresh();
  });

  elements.newWorkspaceBtn.addEventListener("click", async () => {
    const workspace = await window.agentDesk.createWorkspace();
    selectedWorkspaceId = workspace.id;
    selectedTaskId = null;
    currentFileDir = ".";
    selectedFilePath = "";
    selectedFileContent = "";
    await refresh();
  });

  elements.newWindowBtn.addEventListener("click", () => window.agentDesk.newWindow());
  elements.exportStateBtn.addEventListener("click", async () => window.agentDesk.exportState());
  elements.importStateBtn.addEventListener("click", async () => {
    const result = await window.agentDesk.importState();
    if (!result?.canceled) {
      selectedWorkspaceId = null;
      selectedTaskId = null;
      await refresh();
    }
  });
  elements.refreshBtn.addEventListener("click", refresh);
  elements.historyBtn.addEventListener("click", toggleHistoryModal);
  elements.closeHistoryBtn.addEventListener("click", closeHistoryModal);
  elements.settingsFab.addEventListener("click", toggleSettingsModal);
  elements.closeSettingsBtn.addEventListener("click", closeSettingsModal);
  elements.closeStatusFocusBtn.addEventListener("click", closeStatusFocus);
  elements.historyModal.addEventListener("click", (event) => {
    if (event.target === elements.historyModal) {
      closeHistoryModal();
    }
  });
  elements.settingsModal.addEventListener("click", (event) => {
    if (event.target === elements.settingsModal) {
      closeSettingsModal();
    }
  });
  elements.statusFocusModal.addEventListener("click", (event) => {
    if (event.target === elements.statusFocusModal) {
      closeStatusFocus();
    }
  });
  elements.historySearchInput.addEventListener("input", (event) => {
    historySearch = event.target.value;
    historyModalOpen = true;
    historySelectedTaskId = null;
    render();
  });
  elements.historyWorkspaceSelect.addEventListener("change", (event) => {
    historyWorkspaceFilter = event.target.value;
    historySelectedTaskId = null;
    render();
  });
  elements.historySortSelect.addEventListener("change", (event) => {
    historySort = event.target.value;
    render();
  });
  elements.historyList.addEventListener("click", (event) => {
    const button = event.target.closest("[data-history-task-id]");
    if (!button) return;
    selectHistoryTask(button.dataset.historyTaskId);
    render();
  });
  elements.historyTaskTitle.addEventListener("input", bindHistoryDraftInputs);
  elements.historyTaskPrompt.addEventListener("input", bindHistoryDraftInputs);
  elements.historyLoadBtn.addEventListener("click", () => {
    const task = getHistorySelectedTask();
    if (!task) return;
    loadTaskIntoComposer(task, {
      title: elements.historyTaskTitle.value || task.title,
      prompt: elements.historyTaskPrompt.value || task.prompt,
      workspaceId: historyDraftWorkspaceId || task.workspaceId,
      agentIds: historyDraftAgentIds.length ? historyDraftAgentIds : task.agentIds
    });
    showToast("已载入主编辑器", "success");
  });
  elements.historySaveBtn.addEventListener("click", saveHistoryTask);
  elements.historyDispatchBtn.addEventListener("click", dispatchHistoryTask);

  document.addEventListener("keydown", (event) => {
    if (settingsModalOpen && event.key === "Escape") {
      closeSettingsModal();
      return;
    }
    if (focusedStatusKey && event.key === "Escape") {
      closeStatusFocus();
      return;
    }
    if (historyModalOpen && event.key === "Escape") {
      closeHistoryModal();
      return;
    }
    const composeTarget = event.target === elements.taskPrompt || event.target === elements.taskTitle;
    if (composeTarget && (event.ctrlKey || event.metaKey) && event.key === "Enter") {
      event.preventDefault();
      elements.createTaskBtn.click();
    }
  });
}

async function main() {
  setupEvents();
  window.agentDesk.onSnapshot((nextSnapshot) => {
    snapshot = nextSnapshot;
    if (!selectedWorkspaceId && snapshot.workspaces?.length) {
      selectedWorkspaceId = snapshot.workspaces[0].id;
    }
    syncSelectedAgent();
    syncSelectedTask();
    render();
  });
  await refresh();
}

window.addEventListener("unhandledrejection", (event) => {
  event.preventDefault();
  showToast(`操作失败：${event.reason?.message || event.reason || "未知错误"}`);
});

window.addEventListener("error", (event) => {
  showToast(`界面错误：${event.error?.message || event.message || "未知错误"}`);
});

main().catch((error) => {
  document.body.innerHTML = `<pre style="padding:24px;color:#c0392b">${escapeHtml(error.stack || error.message)}</pre>`;
});
