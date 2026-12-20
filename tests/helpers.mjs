// Shared test utilities: an in-memory KV binding, a scriptable mock OpenAI-compatible server,
// and request helpers that call Pages Functions' onRequest exports directly.
import { HERO_BY_ID } from "../public/heroes.js";

export class MemoryKV {
  constructor() {
    this.store = new Map();
  }
  async get(key) {
    const entry = this.store.get(key);
    if (!entry) return null;
    if (entry.expiresAt && entry.expiresAt <= Date.now()) {
      this.store.delete(key);
      return null;
    }
    return entry.value;
  }
  async put(key, value, options = {}) {
    const expiresAt = options?.expirationTtl ? Date.now() + Number(options.expirationTtl) * 1000 : null;
    this.store.set(key, { value: String(value), expiresAt });
  }
  async delete(key) {
    this.store.delete(key);
  }
  async list() {
    return [...this.store.keys()];
  }
}

export function makeEnv(overrides = {}) {
  const env = {
    BP_KV: new MemoryKV(),
    SESSION_SECRET: "unit-test-secret-0123456789",
    LLM_BASE_URL: "https://mock-llm.invalid/v1",
    LLM_API_KEY: "unit-test-key",
    LLM_MODEL: "mock-dota-coach",
    LLM_JSON_MODE: "off",
    LLM_ATTEMPTS: 1,
    LLM_TIMEOUT_MS: 2500,
    LLM_RAW: "AI",
    ...overrides,
  };
  if (!env.LLM_FETCH) env.LLM_FETCH = createMockLlm(env);
  return env;
}

/** A mock LLM that picks the first available heroes and returns a valid review. */
export function createMockLlm(env) {
  const state = { calls: 0, decisions: 0, reviews: 0, lastRequest: null };
  const fetchImpl = async (_url, init) => {
    state.calls += 1;
    const body = JSON.parse(init.body);
    state.lastRequest = body;
    const system = body.messages?.[0]?.content || "";
    const user = body.messages?.[1]?.content || "";
    const payload = user.slice(user.indexOf("{"));
    let content;
    if (system.includes("终局复盘")) {
      state.reviews += 1;
      const review = {
        scores: {
          radiant: { lane: 8, midgame: 7, teamfight: 6, lategame: 7, draft: 8 },
          dire: { lane: 7, midgame: 6, teamfight: 8, lategame: 9, draft: 7 },
        },
        winrate: { direMin: 54, direMax: 58 },
        keyFactors: ["天灾双核发育更顺，中期团战先手更扎实。", "近卫前期对线有优势，需要把节奏压在 25 分钟前。"],
        summary: "天灾阵容容错更高，略占上风但要小心近卫前期的强压。",
      };
      if (system.includes("feedbackResponse")) {
        review.feedbackResponse = {
          summary: "重新核对后，采纳了玩家指出的合理节奏，同时保留有 BP 数据依据的结论。",
          items: [{
            point: "玩家指出上一版复盘忽略了阵容的节奏差异",
            stance: "partially_accepted",
            reply: "核对后确认这一点值得纳入，已重新评估相关维度；但原有数据依据的部分仍然保留。",
          }],
        };
      }
      content = JSON.stringify(review);
    } else {
      state.decisions += 1;
      const data = JSON.parse(payload);
      const count = data.chooseCount;
      const ids = data.availableHeroes.slice(0, count).map((hero) => hero.id);
      content = JSON.stringify({
        heroIds: ids,
        comments: ids.map((id) => `围绕${HERO_BY_ID[id]?.name || id}的节奏来打，先补足阵容短板。`),
      });
    }
    return new Response(
      JSON.stringify({
        id: "mock-completion",
        object: "chat.completion",
        model: body.model,
        choices: [{ index: 0, message: { role: "assistant", content }, finish_reason: "stop" }],
        usage: { prompt_tokens: 100, completion_tokens: 50, total_tokens: 150 },
      }),
      { status: 200, headers: { "content-type": "application/json" } },
    );
  };
  fetchImpl.stats = state;
  return fetchImpl;
}

export function jsonRequest(path, { method = "POST", body, token, deviceToken } = {}) {
  const headers = {};
  if (body !== undefined) headers["content-type"] = "application/json";
  if (token) headers["x-player-token"] = token;
  if (deviceToken) headers["x-device-token"] = deviceToken;
  return new Request(`https://dota-bp.test${path}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
}

export async function call(handler, request, env) {
  const response = await handler({ request, env, params: {}, waitUntil() {}, next() {} });
  const text = await response.text();
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    json = null;
  }
  return { status: response.status, json, text, headers: response.headers };
}

/** Pick the first N available hero ids from a draft state. */
export async function availableFromState(env, prefix, state) {
  const { availableHeroIds } = await import("../functions/_lib/bp-engine.js");
  return availableHeroIds(state).slice(0, state.steps[state.turnIndex].count);
}
