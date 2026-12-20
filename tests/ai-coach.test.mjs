import test from "node:test";
import assert from "node:assert/strict";
import { createDraftState, applyTurn, availableHeroIds, sampleUnique, generatePool, BP_STEPS } from "../functions/_lib/bp-engine.js";
import {
  buildDecisionMessages,
  buildReviewMessages,
  generateAiAction,
  generateReview,
  normalizeWinrate,
  validateDecision,
  validateReview,
} from "../functions/_lib/ai-coach.js";
import { parseJsonContent, LlmError } from "../functions/_lib/llm.js";
import { runReview } from "../functions/_lib/review-service.js";
import { makeEnv, createMockLlm } from "./helpers.mjs";

function finishedGame() {
  let state = createDraftState({ mode: "ai", playerSide: "radiant", timed: false, now: 1_000, pool: generatePool() });
  let at = 2_000;
  for (let i = 0; i < BP_STEPS.length; i += 1) {
    const step = BP_STEPS[state.turnIndex];
    const heroIds = sampleUnique(availableHeroIds(state), step.count);
    state = applyTurn(state, {
      side: step.side,
      heroIds,
      comments: step.side === "dire" ? heroIds.map(() => "测试锐评") : [],
      actor: step.side === "dire" ? "ai" : "player",
      at: (at += 1000),
    });
  }
  assert.equal(state.status, "finished");
  return state;
}

test("parseJsonContent tolerates code fences and short preamble", () => {
  assert.deepEqual(parseJsonContent('{"a":1}'), { a: 1 });
  assert.deepEqual(parseJsonContent('```json\n{"a":2}\n```'), { a: 2 });
  assert.deepEqual(parseJsonContent('好的，结果如下：\n{"a":3}\n希望有帮助'), { a: 3 });
  assert.throws(() => parseJsonContent("not json at all"), (error) => error instanceof LlmError && error.code === "LLM_BAD_JSON");
});

test("normalizeWinrate always produces complementary integer intervals with sane width", () => {
  assert.deepEqual(normalizeWinrate(58, 62), { dire: { min: 58, max: 62 }, radiant: { min: 38, max: 42 } });
  // Order swapped, narrow point estimate and overly broad estimate get bounded.
  for (const [a, b] of [[62, 58], [55, 55], [10, 95], [-20, 130], ["58", "62"]]) {
    const out = normalizeWinrate(a, b);
    assert.equal(out.dire.min + out.radiant.max, 100);
    assert.equal(out.dire.max + out.radiant.min, 100);
    assert.ok(out.dire.min >= 0 && out.dire.max <= 100 && out.dire.max >= out.dire.min);
    assert.ok(out.dire.max - out.dire.min >= 2 && out.dire.max - out.dire.min <= 10);
  }
  assert.throws(() => normalizeWinrate(undefined, 50));
  assert.throws(() => normalizeWinrate(NaN, 50));
});

test("validateDecision enforces count, availability, uniqueness and one comment per hero", () => {
  const state = createDraftState({ mode: "ai", playerSide: "radiant", timed: false });
  const available = availableHeroIds(state);
  const step = BP_STEPS[5]; // Dire 1/2P double pick, for validation only
  const pool = available.slice(0, 3);
  const ok = validateDecision(
    { heroIds: [pool[0], pool[1]], comments: ["先补一手团控，接团更稳。", "再拿一个后期核心，补足输出。"] },
    step,
    new Set(available),
  );
  assert.deepEqual(ok.heroIds, [pool[0], pool[1]]);
  assert.equal(ok.comments.length, 2);
  assert.throws(() => validateDecision({ heroIds: [pool[0]], comments: ["只有一个人"] }, step, new Set(available)));
  assert.throws(() => validateDecision({ heroIds: [pool[0], pool[0]], comments: ["a", "b"] }, step, new Set(available)));
  assert.throws(() => validateDecision({ heroIds: [pool[0], "nope"], comments: ["a", "b"] }, step, new Set(available)));
  assert.throws(() => validateDecision({ heroIds: [pool[0], pool[1]], comments: ["a"] }, step, new Set(available)));
  assert.throws(() => validateDecision({ heroIds: [pool[0], pool[1]], comments: ["a", "  "] }, step, new Set(available)));
  // Single comment string is tolerated for a single pick.
  const single = validateDecision({ heroIds: [pool[0]], comments: "先断对手的节奏。" }, BP_STEPS[0], new Set(available));
  assert.equal(single.comments.length, 1);
});

test("validateReview computes totals and normalises win-rate intervals", () => {
  const raw = {
    scores: {
      radiant: { lane: 8, midgame: 7, teamfight: 6, lategame: 7, draft: 8 },
      dire: { lane: 7, midgame: 6, teamfight: 8, lategame: 9, draft: 7 },
    },
    winrate: { direMin: 54, direMax: 58 },
    keyFactors: ["天灾中期团战更扎实，先手更稳定。", "近卫需要把比赛拖到 35 分钟以后。"],
    summary: "天灾略占上风，但近卫的后期上限不容忽视。",
  };
  const out = validateReview(raw);
  assert.equal(out.scores.radiant.total, 36);
  assert.equal(out.scores.dire.total, 37);
  assert.deepEqual(out.winrate.radiant, { min: 42, max: 46 });
  assert.equal(out.favored, "dire");
  assert.equal(out.keyFactors.length, 2);
  // Clamps out-of-range integers instead of crashing the whole review for a minor model slip.
  const clamped = validateReview({
    ...raw,
    scores: { radiant: { lane: 12, midgame: -2, teamfight: 6, lategame: 7, draft: 8 }, dire: raw.scores.dire },
  });
  assert.equal(clamped.scores.radiant.lane, 10);
  assert.equal(clamped.scores.radiant.midgame, 0);
  assert.throws(() => validateReview({ ...raw, scores: { radiant: raw.scores.radiant } }));
  assert.throws(() => validateReview({ ...raw, winrate: {} }));
  assert.throws(() => validateReview({ ...raw, keyFactors: [] }));
  assert.throws(() => validateReview({ ...raw, summary: " " }));
});

test("decision prompt contains the full board and valid review prompts are JSON-shaped", () => {
  let state = createDraftState({ mode: "ai", playerSide: "radiant", timed: false, pool: generatePool() });
  state = applyTurn(state, { side: "radiant", heroIds: [availableHeroIds(state)[0]], at: 10 });
  const step = BP_STEPS[state.turnIndex];
  const messages = buildDecisionMessages(state, { index: state.turnIndex, ...step });
  assert.equal(messages.length, 2);
  assert.match(messages[0].content, /只输出一个 JSON 对象/);
  const data = JSON.parse(messages[1].content.slice(messages[1].content.indexOf("{")));
  assert.equal(data.yourSide, "天灾");
  assert.equal(data.phase, "Ban");
  assert.equal(data.chooseCount, 1);
  assert.equal(data.availableHeroes.length, 27);
  assert.equal(data.history.length, 1);

  const finished = finishedGame();
  const reviewMessages = buildReviewMessages(finished);
  const reviewData = JSON.parse(reviewMessages[1].content.slice(reviewMessages[1].content.indexOf("{")));
  assert.equal(reviewData.completeHistory.length, 10);
  assert.equal(reviewData.radiantLineup.length, 5);
  assert.equal(reviewData.direLineup.length, 5);
  assert.equal(Object.values(reviewData.initialPool).flat().length, 28);
  assert.match(reviewMessages[0].content, /direMin/);
});

test("generateAiAction uses the mock model when valid, and exposes comments + source=model", async () => {
  const env = makeEnv();
  let state = createDraftState({ mode: "ai", playerSide: "dire", timed: false, pool: generatePool() });
  const step = BP_STEPS[state.turnIndex]; // Radiant (AI) ban
  const out = await generateAiAction(env, state, { index: 0, ...step });
  assert.equal(out.source, "model");
  assert.equal(out.heroIds.length, 1);
  assert.equal(out.comments.length, 1);
  assert.equal(env.LLM_FETCH.stats.decisions, 1);
});

test("generateAiAction falls back with valid heroes and rule comments if the model invents heroes", async () => {
  const env = makeEnv({
    LLM_ATTEMPTS: "1",
    LLM_FETCH: async (_url, init) => {
      const body = JSON.parse(init.body);
      const data = JSON.parse(body.messages[1].content.slice(body.messages[1].content.indexOf("{")));
      return new Response(JSON.stringify({
        choices: [{ message: { content: JSON.stringify({ heroIds: ["made-up-hero"], comments: ["乱说一句"] }) } }],
      }), { status: 200, headers: { "content-type": "application/json" } });
    },
  });
  const state = createDraftState({ mode: "ai", playerSide: "dire", timed: false, pool: generatePool() });
  const out = await generateAiAction(env, state, { index: 0, ...BP_STEPS[0] });
  assert.equal(out.source, "fallback");
  assert.equal(out.heroIds.length, 1);
  assert.ok(state.pool.includes(out.heroIds[0]));
  assert.equal(out.comments.length, 1);
  assert.ok(out.comments[0].length > 4);
});

test("review service persists error state with friendly message instead of throwing; retry can succeed", async () => {
  const state = finishedGame();
  const failing = makeEnv({
    LLM_ATTEMPTS: "1",
    LLM_FETCH: async () => new Response(JSON.stringify({ error: { message: "invalid api key" } }), { status: 401 }),
  });
  let latest = null;
  const failed = await runReview({ env: failing, state, save: async (next) => { latest = next; } });
  assert.equal(failed.reviewStatus, "error");
  assert.equal(latest.reviewStatus, "error");
  assert.match(failed.reviewError, /认证失败/);
  assert.equal(failed.review, null);
  assert.ok(failed.version > state.version);

  const working = makeEnv();
  const ready = await runReview({ env: working, state: { ...failed, reviewStatus: "idle", reviewError: null }, save: async (next) => { latest = next; } });
  assert.equal(ready.reviewStatus, "ready");
  assert.equal(latest.reviewStatus, "ready");
  assert.equal(ready.review.scores.dire.total, 37);
  assert.deepEqual(ready.review.winrate.radiant, { min: 42, max: 46 });
  // Calling again when ready must not call the model again.
  const before = working.LLM_FETCH.stats.reviews;
  const again = await runReview({ env: working, state: ready, save: async () => { throw new Error("should not save"); } });
  assert.equal(again.review.generatedAt, ready.review.generatedAt);
  assert.equal(working.LLM_FETCH.stats.reviews, before);
});

test("review service returns friendly not-configured error and pending lease prevents duplicate work", async () => {
  const state = finishedGame();
  const env = makeEnv({ LLM_API_KEY: "", LLM_BASE_URL: "", LLM_ATTEMPTS: "1", LLM_JSON_MODE: "off" });
  const failed = await runReview({ env, state, save: async () => {} });
  assert.equal(failed.reviewStatus, "error");
  assert.match(failed.reviewError, /尚未配置/);

  // A live pending lease must return the state without invoking the model.
  const working = makeEnv();
  const pending = { ...state, reviewStatus: "pending", reviewStartedAt: Date.now() };
  const returned = await runReview({ env: working, state: pending, save: async () => { throw new Error("should not save"); } });
  assert.equal(returned, pending);
  assert.equal(working.LLM_FETCH.stats.reviews, 0);
});

test("llm request sends the configured model and secret only as a bearer header, never in the body", async () => {
  const env = makeEnv();
  const state = createDraftState({ mode: "ai", playerSide: "dire", timed: false, pool: generatePool() });
  await generateReview(env, finishedGame());
  const req = env.LLM_FETCH.stats.lastRequest;
  assert.equal(req.model, "mock-dota-coach");
  assert.equal(JSON.stringify(req).includes("unit-test-key"), false);
  assert.equal(JSON.stringify(state).includes("unit-test-key"), false);
  assert.equal(env.LLM_FETCH.stats.reviews, 1);
});
