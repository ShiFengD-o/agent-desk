const https = require("https");
const http = require("http");
const { URL } = require("url");

function stripCodeFence(text) {
  const trimmed = String(text || "").trim();
  const fenced = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  return fenced ? fenced[1].trim() : trimmed;
}

function parseStructuredPayload(text) {
  const trimmed = String(text || "").trim();
  if (!trimmed) {
    return null;
  }

  const candidates = [trimmed, stripCodeFence(trimmed)];
  const firstBrace = trimmed.indexOf("{");
  const lastBrace = trimmed.lastIndexOf("}");
  if (firstBrace >= 0 && lastBrace > firstBrace) {
    candidates.push(trimmed.slice(firstBrace, lastBrace + 1));
  }
  const firstBracket = trimmed.indexOf("[");
  const lastBracket = trimmed.lastIndexOf("]");
  if (firstBracket >= 0 && lastBracket > firstBracket) {
    candidates.push(trimmed.slice(firstBracket, lastBracket + 1));
  }

  for (const candidate of candidates) {
    try {
      const parsed = JSON.parse(candidate);
      if (parsed && typeof parsed === "object") {
        return parsed;
      }
    } catch {
      // Try the next candidate.
    }
  }

  return null;
}

function postJson(targetUrl, headers, body, signal, timeoutMs = 120000) {
  return new Promise((resolve, reject) => {
    const url = new URL(targetUrl);
    const client = url.protocol === "https:" ? https : http;
    const req = client.request(
      {
        method: "POST",
        hostname: url.hostname,
        port: url.port || (url.protocol === "https:" ? 443 : 80),
        path: `${url.pathname}${url.search}`,
        headers: {
          "content-type": "application/json",
          ...headers
        },
        signal
      },
      (res) => {
        let data = "";
        res.on("data", (chunk) => (data += chunk));
        res.on("end", () => {
          if (res.statusCode < 200 || res.statusCode >= 300) {
            const detail = data.slice(0, 800) || `HTTP ${res.statusCode}`;
            reject(new Error(`Provider request failed (${res.statusCode}): ${detail}`));
            return;
          }
          try {
            resolve({ statusCode: res.statusCode, body: data ? JSON.parse(data) : null });
          } catch (error) {
            reject(new Error(`Provider returned invalid JSON: ${error.message}`));
          }
        });
      }
    );
    req.setTimeout(timeoutMs, () => {
      req.destroy(new Error(`Provider request timed out after ${timeoutMs}ms.`));
    });
    req.on("error", reject);
    if (signal) {
      if (signal.aborted) {
        req.destroy(new Error("Aborted"));
        return;
      }
      signal.addEventListener("abort", () => req.destroy(new Error("Aborted")), { once: true });
    }
    req.write(JSON.stringify(body));
    req.end();
  });
}

function throwIfAborted(signal) {
  if (signal?.aborted) {
    throw new Error("Aborted");
  }
}

class MockProvider {
  constructor(config) {
    this.config = config;
  }

  async complete({ agent, task, context, tools, signal }) {
    throwIfAborted(signal);
    const prompt = [
      `Agent: ${agent.name}`,
      `Role: ${agent.role}`,
      `Task: ${task.title}`,
      `Context: ${context}`,
      `Available tools: ${tools.map((tool) => tool.name).join(", ")}`
    ].join("\n");
    throwIfAborted(signal);

    return {
      text: [
        `我是 ${agent.name}。`,
        `我已经收到任务“${task.title}”。`,
        `当前会先按角色 ${agent.role} 拆解上下文，并给出一个可执行的下一步。`,
        "",
        `提示摘要：`,
        prompt.split("\n").slice(0, 4).join("\n")
      ].join("\n"),
      toolCalls: []
    };
  }
}

class OpenAICompatibleProvider {
  constructor(config) {
    this.config = config;
  }

  async complete({ agent, task, context, tools, signal }) {
    assertProviderConfig(this.config, "openai-compatible");
    const response = await postJson(
      `${this.config.baseUrl.replace(/\/$/, "")}/chat/completions`,
      {
        authorization: `Bearer ${this.config.apiKey}`
      },
      {
        model: this.config.model,
        messages: [
          { role: "system", content: agent.systemPrompt },
          {
            role: "user",
            content: [
              `Task: ${task.title}`,
              `Instruction: ${task.prompt}`,
              `Workspace context:\n${context}`,
              `Tool list:\n${tools.map((tool) => `${tool.name}: ${tool.description}`).join("\n")}`,
              `Return JSON with text and optional toolCalls.`
            ].join("\n\n")
          }
        ],
        temperature: 0.4
      },
      signal,
      this.config.timeoutMs
    );

    const text = response?.body?.choices?.[0]?.message?.content || "";
    return parseAgentPayload(text);
  }
}

class AnthropicCompatibleProvider {
  constructor(config) {
    this.config = config;
  }

  async complete({ agent, task, context, tools, signal }) {
    assertProviderConfig(this.config, "anthropic-compatible");
    const response = await postJson(
      `${this.config.baseUrl.replace(/\/$/, "")}/messages`,
      {
        "x-api-key": this.config.apiKey,
        "anthropic-version": "2023-06-01"
      },
      {
        model: this.config.model,
        max_tokens: 1024,
        messages: [
          {
            role: "user",
            content: [
              `System: ${agent.systemPrompt}`,
              `Task: ${task.title}`,
              `Instruction: ${task.prompt}`,
              `Workspace context:\n${context}`,
              `Tool list:\n${tools.map((tool) => `${tool.name}: ${tool.description}`).join("\n")}`,
              `Return JSON with text and optional toolCalls.`
            ].join("\n\n")
          }
        ]
      },
      signal,
      this.config.timeoutMs
    );

    const text = response?.body?.content?.map((part) => part.text).join("") || "";
    return parseAgentPayload(text);
  }
}

class OpenAIResponsesProvider {
  constructor(config) {
    this.config = config;
  }

  async complete({ agent, task, context, tools, signal }) {
    assertProviderConfig(this.config, "openai-responses");
    const response = await postJson(
      `${this.config.baseUrl.replace(/\/$/, "")}/responses`,
      {
        authorization: `Bearer ${this.config.apiKey}`
      },
      {
        model: this.config.model,
        instructions: agent.systemPrompt,
        input: [
          `Task: ${task.title}`,
          `Instruction: ${task.prompt}`,
          `Workspace context:\n${context}`,
          `Available tools: ${tools.map((tool) => `${tool.name}: ${tool.description}`).join("\n")}`,
          "Return JSON with text and optional toolCalls."
        ].join("\n\n")
      },
      signal,
      this.config.timeoutMs
    );

    const outputText = response?.body?.output_text ||
      response?.body?.output
        ?.flatMap((item) => item.content || [])
        ?.map((part) => part.text || part.value || "")
        ?.join("") ||
      "";
    return parseAgentPayload(outputText);
  }
}

function assertProviderConfig(config = {}, type) {
  if (!config.baseUrl || !/^https?:\/\//i.test(String(config.baseUrl))) {
    throw new Error(`${type} provider requires a valid http(s) base URL.`);
  }
  if (!config.model) {
    throw new Error(`${type} provider requires a model name.`);
  }
  if (!config.apiKey) {
    throw new Error(`${type} provider requires an API key.`);
  }
}

function parseAgentPayload(text) {
  const trimmed = String(text || "").trim();
  if (!trimmed) {
    return { rawText: "", structured: null, text: "", toolCalls: [] };
  }

  const structured = parseStructuredPayload(trimmed);
  if (structured && !Array.isArray(structured)) {
    return {
      rawText: trimmed,
      structured,
      text: typeof structured.text === "string" && structured.text.trim() ? structured.text : trimmed,
      toolCalls: Array.isArray(structured.toolCalls) ? structured.toolCalls : []
    };
  }

  return { rawText: trimmed, structured: null, text: trimmed, toolCalls: [] };
}

function createProvider(config = {}) {
  const type = config.type || "mock";
  if (type === "openai-compatible") {
    return new OpenAICompatibleProvider(config);
  }
  if (type === "anthropic-compatible") {
    return new AnthropicCompatibleProvider(config);
  }
  if (type === "openai-responses") {
    return new OpenAIResponsesProvider(config);
  }
  return new MockProvider(config);
}

module.exports = {
  createProvider,
  parseAgentPayload,
  parseStructuredPayload
};
