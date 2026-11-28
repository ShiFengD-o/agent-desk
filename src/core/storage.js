const fs = require("fs");
const path = require("path");

function ensureDir(dirPath) {
  fs.mkdirSync(dirPath, { recursive: true });
}

function resolveBaseDir(app) {
  if (process.env.AGENT_DESK_HOME) {
    return process.env.AGENT_DESK_HOME;
  }
  if (process.env.AGENT_DESK_DATA_DIR) {
    return process.env.AGENT_DESK_DATA_DIR;
  }
  if (process.env.AGENT_DESK_APP_DIR) {
    return path.join(process.env.AGENT_DESK_APP_DIR, "data");
  }
  if (app?.getAppPath) {
    try {
      return path.join(app.getAppPath(), "data");
    } catch {
      // Fall through to the Electron userData path.
    }
  }
  return app.getPath("userData");
}

function defaultPaths(app) {
  const baseDir = resolveBaseDir(app);
  const dataDir = path.join(baseDir, "agent-desk");
  ensureDir(dataDir);
  return {
    dataDir,
    stateFile: path.join(dataDir, "state.json"),
    workspaceDir: path.join(dataDir, "workspace")
  };
}

function createStore() {
  return {
    load(app) {
      const paths = defaultPaths(app);
      try {
        if (fs.existsSync(paths.stateFile)) {
          return JSON.parse(fs.readFileSync(paths.stateFile, "utf8"));
        }
      } catch {
        // Fall through to a fresh state.
      }
      return null;
    },
    save(app, state) {
      const paths = defaultPaths(app);
      fs.writeFileSync(paths.stateFile, JSON.stringify(state, null, 2), "utf8");
      return paths;
    },
    paths(app) {
      return defaultPaths(app);
    }
  };
}

module.exports = { createStore };
