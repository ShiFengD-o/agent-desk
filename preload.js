const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("agentDesk", {
  getSnapshot: () => ipcRenderer.invoke("app:getSnapshot"),
  getBridgeInfo: () => ipcRenderer.invoke("app:getBridgeInfo"),
  createWorkspace: (name) => ipcRenderer.invoke("app:createWorkspace", { name }),
  createTask: (payload) => ipcRenderer.invoke("app:createTask", payload),
  updateTask: (payload) => ipcRenderer.invoke("app:updateTask", payload),
  createTasks: (payload) => ipcRenderer.invoke("app:createTasks", payload),
  createPlannedTask: (payload) => ipcRenderer.invoke("app:createPlannedTask", payload),
  requestReview: (payload) => ipcRenderer.invoke("app:requestReview", payload),
  approveTask: (taskId) => ipcRenderer.invoke("app:approveTask", taskId),
  cancelTask: (taskId) => ipcRenderer.invoke("app:cancelTask", taskId),
  retryTask: (taskId) => ipcRenderer.invoke("app:retryTask", taskId),
  updateAgent: (payload) => ipcRenderer.invoke("app:updateAgent", payload),
  updateSettings: (payload) => ipcRenderer.invoke("app:updateSettings", payload),
  syncProviders: () => ipcRenderer.invoke("app:syncProviders"),
  listWorkspaceFiles: (relativePath) => ipcRenderer.invoke("app:listWorkspaceFiles", relativePath),
  readWorkspaceFile: (relativePath) => ipcRenderer.invoke("app:readWorkspaceFile", relativePath),
  writeWorkspaceFile: (payload) => ipcRenderer.invoke("app:writeWorkspaceFile", payload),
  addTemplate: (payload) => ipcRenderer.invoke("app:addTemplate", payload),
  deleteTemplate: (templateId) => ipcRenderer.invoke("app:deleteTemplate", templateId),
  exportState: () => ipcRenderer.invoke("app:exportState"),
  importState: () => ipcRenderer.invoke("app:importState"),
  newWindow: () => ipcRenderer.invoke("app:newWindow"),
  openExternal: (url) => ipcRenderer.invoke("app:openExternal", url),
  onSnapshot: (handler) => {
    const listener = (_, snapshot) => handler(snapshot);
    ipcRenderer.on("app:snapshot", listener);
    return () => ipcRenderer.removeListener("app:snapshot", listener);
  }
});
