import { createHash } from "node:crypto";

const providerDefaults = {
  openai: { baseURL: "https://api.openai.com/v1", key: "OPENAI_API_KEY" },
  omlx: { baseURL: "http://127.0.0.1:8000/v1", key: "OMLX_API_KEY" },
  ollama: { baseURL: "http://127.0.0.1:11434/v1" },
};

const minuteMs = 60_000;

const controlledRequestFields = new Set([
  "api_key", "authorization", "headers", "base_url", "endpoint", "url",
  "model", "messages", "input", "instructions", "prompt", "tools", "tool_choice",
  "conversation", "previous_response_id", "background", "stream", "stream_options", "n",
  "max_tokens", "max_completion_tokens", "max_output_tokens", "temperature", "top_p",
  "reasoning", "reasoning_effort", "__proto__", "constructor", "prototype",
]);

function numberSetting(env, name, { min, max = Infinity, integer = false, fallback }) {
  const raw = env[name]?.trim();
  if (!raw) return fallback;
  const value = Number(raw);
  if (!Number.isFinite(value) || value < min || value > max || (integer && !Number.isSafeInteger(value))) {
    const range = max === Infinity ? `at least ${min}` : `from ${min} to ${max}`;
    throw new Error(`${name} must be ${integer ? "an integer" : "a number"} ${range}.`);
  }
  return value;
}

function localEndpoint(value) {
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new Error("Set APP_ENGINE_MODEL_BASE_URL to a local OpenAI-compatible /v1 endpoint.");
  }
  if (!["http:", "https:"].includes(url.protocol)
      || !["127.0.0.1", "localhost", "[::1]"].includes(url.hostname)
      || url.username || url.password || url.search || url.hash || !/\/v1\/?$/.test(url.pathname)) {
    throw new Error("Set APP_ENGINE_MODEL_BASE_URL to a local OpenAI-compatible /v1 endpoint.");
  }
  return url.href.replace(/\/$/, "");
}

function requestExtras(raw) {
  if (!raw?.trim()) return {};
  let body;
  try {
    body = JSON.parse(raw);
  } catch {
    throw new Error("APP_ENGINE_MODEL_EXTRA_BODY must be a JSON object.");
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    throw new Error("APP_ENGINE_MODEL_EXTRA_BODY must be a JSON object.");
  }
  if (Object.keys(body).some(key => controlledRequestFields.has(key.toLowerCase()))) {
    throw new Error("APP_ENGINE_MODEL_EXTRA_BODY cannot override connection, prompt, tool, framing, or named tuning settings.");
  }
  return body;
}

function reasoningEffort(env, name, provider) {
  const effort = env[name]?.trim();
  if (!effort) return undefined;
  const levels = ["none", "minimal", "low", "medium", "high", "xhigh", "max"];
  if (levels.includes(effort)) return effort;
  const numeric = Number(effort);
  if (provider === "omlx" && numeric >= 0.1 && numeric <= 0.99) return numeric;
  throw new Error(`${name} must be a supported effort level (${levels.join(", ")})${provider === "omlx" ? " or a number from 0.1 to 0.99" : ""}.`);
}

export function readModelConfig(env) {
  const provider = env.APP_ENGINE_PROVIDER?.trim() || "openai";
  if (!Object.hasOwn(providerDefaults, provider)) {
    throw new Error("Set APP_ENGINE_PROVIDER to omlx, openai, or ollama.");
  }
  const model = env.APP_ENGINE_MODEL?.trim();
  if (!model) throw new Error("Set APP_ENGINE_MODEL to a model supported by the configured provider.");

  const defaults = providerDefaults[provider];
  const apiKey = defaults.key ? env[defaults.key]?.trim() : "ollama";
  if (!apiKey) throw new Error(`Set ${defaults.key} to use the ${provider} provider.`);
  const baseURL = provider === "openai"
    ? defaults.baseURL
    : localEndpoint(env.APP_ENGINE_MODEL_BASE_URL?.trim() || defaults.baseURL);
  const omlx = provider === "omlx";
  const maxOutputTokens = numberSetting(env, "APP_ENGINE_MODEL_MAX_OUTPUT_TOKENS", {
    min: 1, integer: true, fallback: omlx ? 32_768 : 12_000,
  });
  const maxRetries = numberSetting(env, "APP_ENGINE_MODEL_MAX_RETRIES", { min: 0, integer: true, fallback: 0 });
  const stepMs = numberSetting(env, "APP_ENGINE_MODEL_STEP_TIMEOUT_MS", {
    min: 1, integer: true, fallback: (omlx ? 60 : 4) * minuteMs,
  });
  const temperature = numberSetting(env, "APP_ENGINE_MODEL_TEMPERATURE", { min: 0, max: 2 });
  const topP = numberSetting(env, "APP_ENGINE_MODEL_TOP_P", { min: 0, max: 1 });
  const effort = reasoningEffort(env, "APP_ENGINE_MODEL_REASONING_EFFORT", provider);
  const repairReasoningEffort = reasoningEffort(env, "APP_ENGINE_REPAIR_REASONING_EFFORT", provider);
  const extraBody = requestExtras(env.APP_ENGINE_MODEL_EXTRA_BODY);
  const extraBodyDigest = Object.keys(extraBody).length > 0
    ? `sha256:${createHash("sha256").update(JSON.stringify(extraBody)).digest("hex")}`
    : undefined;
  const local = provider !== "openai";
  if (local) {
    // The hosted model catalog may filter sampling for local aliases. Apply
    // validated chat settings on the wire so the local server interprets them.
    if (effort !== undefined) extraBody.reasoning_effort = effort;
    if (temperature !== undefined) extraBody.temperature = temperature;
    if (topP !== undefined) extraBody.top_p = topP;
  }

  const stageDefaults = {
    plan: { maxSteps: 12, totalMs: (omlx ? 90 : 5) * minuteMs },
    implement: { maxSteps: 32, totalMs: (omlx ? 120 : 12) * minuteMs },
    repair: { maxSteps: 24, totalMs: (omlx ? 90 : 10) * minuteMs },
  };
  const stages = Object.fromEntries(Object.entries(stageDefaults).map(([stage, fallback]) => {
    const prefix = `APP_ENGINE_${stage.toUpperCase()}`;
    return [stage, {
      maxSteps: numberSetting(env, `${prefix}_MAX_STEPS`, { min: 1, integer: true, fallback: fallback.maxSteps }),
      totalMs: numberSetting(env, `${prefix}_TIMEOUT_MS`, { min: 1, integer: true, fallback: fallback.totalMs }),
    }];
  }));

  return {
    provider, model, baseURL, apiKey, extraBody, stages, repairReasoningEffort,
    modelSettings: { maxOutputTokens, maxRetries, timeout: { stepMs }, ...(!local && { temperature, topP }) },
    providerOptions: local ? undefined : { openai: { reasoningEffort: effort } },
    recordedSettings: {
      maxOutputTokens, maxRetries, stepMs, stages,
      ...(effort !== undefined && { reasoningEffort: effort }),
      ...(repairReasoningEffort !== undefined && { repairReasoningEffort }),
      ...(temperature !== undefined && { temperature }),
      ...(topP !== undefined && { topP }),
      ...(extraBodyDigest && { extraBodyDigest }),
    },
  };
}
