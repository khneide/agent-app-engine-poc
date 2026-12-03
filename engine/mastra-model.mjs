import { createOpenAI } from "@ai-sdk/openai";
import { Agent } from "undici";
import { readModelConfig } from "./model-config.mjs";

// A non-streaming oMLX response can take longer than fetch's five-minute
// header timeout. Mastra's per-call and stage deadlines bound its abort signal.
const omlxDispatcher = new Agent({ headersTimeout: 0, bodyTimeout: 0 });

export function providerFailure(provider, error) {
  // Provider error bodies can echo request headers, prompts, or secrets.
  for (let cause = error; cause && typeof cause === "object"; cause = cause.cause) {
    const status = cause.statusCode;
    if (Number.isInteger(status) && status >= 400 && status <= 599) {
      const action = status === 401 || status === 403
        ? "Check the model provider credentials and access."
        : "Check the provider endpoint and configured model.";
      return new Error(`${provider} rejected the model request (HTTP ${status}). ${action}`);
    }
  }
  return new Error(`${provider} did not complete the model request. Check provider availability, the configured model, and request time limits.`);
}

export function createMastraModel({ env = process.env, fetch: fetchModel } = {}) {
  const config = readModelConfig(env);
  const { provider, model: modelName, apiKey, baseURL, extraBody } = config;
  const request = fetchModel ?? globalThis.fetch;
  const hasExtras = Object.keys(extraBody).length > 0;
  const client = createOpenAI({
    apiKey, baseURL,
    fetch(url, options) {
      // The SDK owns the request and credentials. Add only the configured body
      // fields that its protocol adapter does not expose.
      const body = hasExtras ? JSON.stringify({ ...JSON.parse(options.body), ...extraBody }) : options.body;
      return request(url, {
        ...options, body, redirect: "error",
        ...(provider === "omlx" && { dispatcher: omlxDispatcher }),
      });
    },
  });
  const model = provider === "openai" ? client.responses(modelName) : client.chat(modelName);
  return { config, model };
}
