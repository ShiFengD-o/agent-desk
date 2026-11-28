const fs = require("fs");
const os = require("os");
const path = require("path");

function readJson(filePath) {
  try {
    return JSON.parse(fs.readFileSync(filePath, "utf8"));
  } catch {
    return null;
  }
}

function readText(filePath) {
  try {
    return fs.readFileSync(filePath, "utf8");
  } catch {
    return "";
  }
}

function escapeRegExp(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function parseTomlValue(text, key) {
  const match = String(text || "").match(new RegExp(`^\\s*${escapeRegExp(key)}\\s*=\\s*[\\\"]([^\\\"]*)[\\\"]`, "m"));
  return match ? match[1].trim() : "";
}

function parseTomlSection(text, sectionName) {
  const lines = String(text || "").split(/\r?\n/);
  const header = `[${sectionName}]`;
  const start = lines.findIndex((line) => line.trim() === header);
  if (start < 0) {
    return "";
  }
  const section = [];
  for (let index = start + 1; index < lines.length; index += 1) {
    if (/^\s*\[[^\]]+\]\s*$/.test(lines[index])) {
      break;
    }
    section.push(lines[index]);
  }
  return section.join("\n");
}

function parseHermesConfig(text) {
  const source = String(text || "");
  return {
    baseUrl: source.match(/^\s*base_url:\s*(\S+)\s*$/m)?.[1] || "",
    model: source.match(/^\s*default:\s*(\S+)\s*$/m)?.[1] || "",
    provider: source.match(/^\s*provider:\s*(\S+)\s*$/m)?.[1] || "",
    apiKey: source.match(/^\s*api_key:\s*(\S+)\s*$/m)?.[1] || ""
  };
}

function publicConfig(config) {
  const { apiKey, ...safe } = config;
  return {
    ...safe,
    secretConfigured: Boolean(apiKey)
  };
}

function discoverCcSwitchProviders(homeDir = process.env.USERPROFILE || os.homedir()) {
  const claudePath = path.join(homeDir, ".claude", "settings.json");
  const hermesPath = path.join(homeDir, ".hermes", "config.yaml");
  const codexPath = path.join(homeDir, ".codex", "config.toml");
  const switchPath = path.join(homeDir, ".cc-switch", "settings.json");

  const claude = readJson(claudePath) || {};
  const claudeEnv = claude.env || {};
  const hermes = parseHermesConfig(readText(hermesPath));
  const codexText = readText(codexPath);
  const codexModelProvider = parseTomlValue(codexText, "model_provider") || "custom";
  const codexModel = parseTomlValue(codexText, "model") || "gpt-5.4";
  const codexSection = parseTomlSection(codexText, `model_providers.${codexModelProvider}`);
  const codexBaseUrl = parseTomlValue(codexSection, "base_url");
  const codexToken = parseTomlValue(codexSection, "experimental_bearer_token");
  const switchSettings = readJson(switchPath) || {};

  const configs = {
    claude: {
      id: "ccswitch-claude",
      label: "Claude Code via CC Switch",
      type: "anthropic-compatible",
      source: "cc-switch",
      sourceApp: "claude",
      sourcePath: claudePath,
      baseUrl: String(claudeEnv.ANTHROPIC_BASE_URL || "").trim(),
      model: String(claudeEnv.ANTHROPIC_MODEL || claudeEnv.ANTHROPIC_DEFAULT_SONNET_MODEL || "").trim(),
      apiKey: String(claudeEnv.ANTHROPIC_AUTH_TOKEN || claudeEnv.ANTHROPIC_API_KEY || "").trim(),
      timeoutMs: 120000,
      currentProviderId: switchSettings.currentProviderClaude || null
    },
    hermes: {
      id: "ccswitch-hermes",
      label: "Hermes via CC Switch",
      type: "openai-compatible",
      source: "cc-switch",
      sourceApp: "hermes",
      sourcePath: hermesPath,
      baseUrl: hermes.baseUrl,
      model: hermes.model,
      apiKey: hermes.apiKey,
      timeoutMs: 120000,
      currentProviderId: hermes.provider || null
    },
    codex: {
      id: "ccswitch-codex",
      label: "ChatGPT/Codex via CC Switch",
      type: "openai-responses",
      source: "cc-switch",
      sourceApp: "codex",
      sourcePath: codexPath,
      baseUrl: codexBaseUrl,
      model: codexModel,
      apiKey: codexToken,
      timeoutMs: 120000,
      currentProviderId: switchSettings.currentProviderCodex || codexModelProvider
    }
  };

  return {
    homeDir,
    switchPath,
    configs,
    publicConfigs: Object.fromEntries(Object.entries(configs).map(([key, config]) => [key, publicConfig(config)]))
  };
}

module.exports = {
  discoverCcSwitchProviders,
  publicConfig
};
