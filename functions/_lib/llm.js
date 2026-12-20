// OpenAI-compatible chat-completions client. Runs only inside Pages Functions; the API key
// never reaches the browser. All prompts ask for a single JSON object and outputs are validated
// by the caller-supplied transform before they can enter game state.
import { intEnv } from "./store.js";

export class LlmError extends Error {
  constructor(code, message, { retryable = true, status = 0 } = {}) {
    super(message);
    this.name = "LlmError";
    this.code = code;
    this.retryable = retryable;
    this.status = status;
  }
}

export function llmTimeoutMs(env, fallback = 16_000) {
  return intEnv(env, "LLM_TIMEOUT_MS", fallback, { min: 2_000, max: 45_000 });
}

export function llmAttempts(env) {
  return intEnv(env, "LLM_ATTEMPTS", 2, { min: 1, max: 3 });
}

function endpointFromEnv(env) {
  const base = String(env.LLM_BASE_URL || "").trim().replace(/\/+$/, "");
  if (!base) return "";
  return base.endsWith("/chat/completions") ? base : `${base}/chat/completions`;
}

function extraBodyFromEnv(env) {
  if (!env.LLM_EXTRA_BODY) return {};
  try {
    const parsed = JSON.parse(String(env.LLM_EXTRA_BODY));
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

/**
 * One chat completion. Retries response_format once without extra fields if the provider rejects
 * JSON mode (many OpenAI-compatible providers do not implement it).
 */
export async function chatCompletion(
  env,
  { messages, temperature = 0.6, maxTokens = 700, label = "request", timeoutMs = undefined },
) {
  const endpoint = endpointFromEnv(env);
  if (!endpoint || !env.LLM_MODEL) {
    throw new LlmError("LLM_NOT_CONFIGURED", "AI 服务尚未配置（缺少 LLM_BASE_URL 或 LLM_MODEL）", { retryable: false });
  }
  if (!env.LLM_API_KEY && String(env.LLM_ALLOW_NO_KEY || "").toLowerCase() !== "true") {
    throw new LlmError("LLM_NOT_CONFIGURED", "AI 服务尚未配置（缺少 LLM_API_KEY）", { retryable: false });
  }
  const fetchImpl = env.LLM_FETCH || env.__LLM_FETCH || globalThis.fetch;
  if (typeof fetchImpl !== "function") throw new LlmError("LLM_NOT_CONFIGURED", "当前运行环境不支持 fetch", { retryable: false });

  const jsonModeSetting = String(env.LLM_JSON_MODE || "json_object").toLowerCase();
  const wantsJsonMode = jsonModeSetting !== "off" && jsonModeSetting !== "none";
  const effectiveTimeout = timeoutMs || llmTimeoutMs(env);

  const perform = async (useJsonMode) => {
    const body = {
      model: env.LLM_MODEL,
      messages,
      stream: false,
      temperature,
      max_tokens: maxTokens,
      ...extraBodyFromEnv(env),
    };
    if (useJsonMode) body.response_format = { type: "json_object" };

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), effectiveTimeout);
    try {
      const response = await fetchImpl(endpoint, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${env.LLM_API_KEY || ""}`,
        },
        body: JSON.stringify(body),
        signal: controller.signal,
      });
      const text = await response.text();
      return { response, text };
    } catch (error) {
      if (controller.signal.aborted || error?.name === "AbortError") {
        throw new LlmError("LLM_TIMEOUT", "AI 响应超时", { retryable: true });
      }
      throw new LlmError("LLM_NETWORK", `AI 网络请求失败：${String(error?.message || error).slice(0, 180)}`, { retryable: true });
    } finally {
      clearTimeout(timer);
    }
  };

  let { response, text } = await perform(wantsJsonMode);
  if (!response.ok && wantsJsonMode && (response.status === 400 || response.status === 422)) {
    // Provider probably does not understand response_format. Try once more as plain chat.
    ({ response, text } = await perform(false));
  }
  if (!response.ok) {
    const retryable = response.status === 408 || response.status === 425 || response.status === 429 || response.status >= 500;
    throw new LlmError(
      "LLM_HTTP",
      `AI 服务返回 HTTP ${response.status}：${String(text).replace(/\s+/g, " ").slice(0, 260)}`,
      { retryable, status: response.status },
    );
  }

  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw new LlmError("LLM_BAD_RESPONSE", "AI 服务返回了无法解析的响应", { retryable: true });
  }
  let content = data?.choices?.[0]?.message?.content;
  if (Array.isArray(content)) {
    content = content.map((part) => (typeof part === "string" ? part : part?.text || "")).join("");
  }
  if (typeof content !== "string" || !content.trim()) {
    console.warn(`[llm] ${label} empty content (model=${env.LLM_MODEL})`);
    throw new LlmError("LLM_EMPTY", "AI 没有返回内容", { retryable: true });
  }
  return content.trim();
}

/** Accept plain JSON, ```json fences, and JSON embedded in a short preamble. */
export function parseJsonContent(raw) {
  let text = String(raw ?? "").replace(/^\uFEFF/, "").trim();
  text = text.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/i, "").trim();
  try {
    return JSON.parse(text);
  } catch {
    const start = text.indexOf("{");
    const end = text.lastIndexOf("}");
    if (start >= 0 && end > start) {
      try {
        return JSON.parse(text.slice(start, end + 1));
      } catch {
        // fall through
      }
    }
    throw new LlmError("LLM_BAD_JSON", "模型输出不是合法 JSON", { retryable: true });
  }
}

/**
 * Ask for JSON, parse it, and run a caller validator. Invalid JSON / schema gets a fresh retry.
 * `transform(parsed)` should return the normalised value or throw on validation failure.
 */
export async function jsonCompletion(
  env,
  { messages, temperature = 0.6, maxTokens = 700, transform, attempts = undefined, timeoutMs = undefined, label = "json" },
) {
  const maxAttempts = attempts ?? llmAttempts(env);
  let lastError;
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      const content = await chatCompletion(env, {
        messages,
        temperature,
        maxTokens,
        label,
        timeoutMs: timeoutMs || llmTimeoutMs(env),
      });
      const parsed = parseJsonContent(content);
      let value;
      try {
        value = transform(parsed);
      } catch (error) {
        throw new LlmError("LLM_BAD_SHAPE", String(error?.message || error || "模型返回字段不合格"), { retryable: true });
      }
      return { value, attempts: attempt };
    } catch (error) {
      lastError = error instanceof LlmError
        ? error
        : new LlmError("LLM_ERROR", String(error?.message || error).slice(0, 240), { retryable: true });
      console.warn(`[llm] ${label} attempt ${attempt}/${maxAttempts}: ${lastError.code} ${lastError.message.slice(0, 180)}`);
      if (!lastError.retryable) break;
    }
  }
  throw lastError || new LlmError("LLM_ERROR", "AI 调用失败");
}
