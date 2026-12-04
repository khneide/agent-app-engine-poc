import { AsyncLocalStorage } from "node:async_hooks";
import { createOpenAI } from "@ai-sdk/openai";
import { isMastraTimeoutError } from "@mastra/core/loop";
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
  const { provider, model: modelName, apiKey, baseURL, extraBody, repairReasoningEffort } = config;
  const request = fetchModel ?? globalThis.fetch;
  const hasExtras = Object.keys(extraBody).length > 0;
  const modelCall = new AsyncLocalStorage();
  const client = createOpenAI({
    apiKey, baseURL,
    async fetch(url, options) {
      const { stage, measurement } = modelCall.getStore() ?? {};
      const localRepair = provider !== "openai" && stage === "repair" && repairReasoningEffort !== undefined;
      // The SDK owns the request and credentials. Add only the configured body
      // fields that its protocol adapter does not expose.
      let body = options.body;
      if (hasExtras || localRepair || measurement) {
        const payload = { ...JSON.parse(body), ...extraBody };
        if (localRepair) payload.reasoning_effort = repairReasoningEffort;
        const effort = payload.reasoning_effort ?? payload.reasoning?.effort;
        if (measurement && effort !== undefined) measurement.reasoningEffort = effort;
        if (hasExtras || localRepair) body = JSON.stringify(payload);
      }
      const response = await request(url, {
        ...options, body, redirect: "error",
        ...(provider === "omlx" && { dispatcher: omlxDispatcher }),
      });
      if (measurement) measurement.httpStatus = response.status;
      return response;
    },
  });
  const adapter = provider === "openai" ? client.responses(modelName) : client.chat(modelName);
  const model = {
    specificationVersion: adapter.specificationVersion,
    provider: adapter.provider,
    modelId: adapter.modelId,
    supportedUrls: adapter.supportedUrls,
    doStream: adapter.doStream.bind(adapter),
    async doGenerate(options) {
      const context = modelCall.getStore();
      if (!context?.recordModelCall) return adapter.doGenerate(options);

      const { stage, attempt, recordModelCall } = context;
      const started = performance.now();
      const measurement = { stage, ...(attempt !== undefined && { attempt }), provider, model: modelName };
      const signal = options.abortSignal;
      let recorded = false;
      function finish(outcome, details) {
        if (recorded) return;
        recorded = true;
        recordModelCall({
          ...measurement, elapsedMs: Math.round(performance.now() - started), outcome, ...details,
        });
      }
      function aborted() {
        // Mastra can return a deadline failure before the adapter's request settles.
        const deadline = isMastraTimeoutError(signal.reason) || signal.reason?.name === "TimeoutError";
        finish("error", { errorKind: deadline ? "deadline" : "aborted" });
      }
      signal?.addEventListener("abort", aborted, { once: true });
      try {
        if (signal?.aborted) aborted();
        const result = await modelCall.run({ ...context, measurement }, () => adapter.doGenerate(options));
        // SDK normalization fills some absent counts with zero. Preserve whether
        // the provider actually reported each count.
        const usage = result.usage.raw ?? {};
        const input = usage.input_tokens_details ?? usage.prompt_tokens_details;
        const output = usage.output_tokens_details ?? usage.completion_tokens_details;
        const tokens = {
          inputTokens: usage.input_tokens ?? usage.prompt_tokens,
          outputTokens: usage.output_tokens ?? usage.completion_tokens,
          cachedInputTokens: input?.cached_tokens,
          cacheWriteInputTokens: input?.cache_write_tokens,
          reasoningOutputTokens: output?.reasoning_tokens,
        };
        const failed = result.finishReason.unified === "error";
        finish(failed ? "error" : "success", {
          ...Object.fromEntries(Object.entries(tokens).filter(([, value]) => Number.isSafeInteger(value) && value >= 0)),
          ...(failed && { errorKind: "provider" }),
        });
        return result;
      } catch (error) {
        finish("error", { errorKind: "provider" });
        throw error;
      } finally {
        signal?.removeEventListener("abort", aborted);
      }
    },
  };

  function runStage(context, generate) {
    const providerOptions = provider === "openai" && context.stage === "repair" && repairReasoningEffort !== undefined
      ? { openai: { reasoningEffort: repairReasoningEffort } }
      : config.providerOptions;
    return modelCall.run(context, () => generate(providerOptions));
  }

  return { config, model, runStage };
}
