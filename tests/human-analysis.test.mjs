import test from "node:test";
import assert from "node:assert/strict";
import {
  BP_STEPS,
  applyTurn,
  availableHeroIds,
  createDraftState,
  generatePool,
  sampleUnique,
  toPublicState,
} from "../functions/_lib/bp-engine.js";
import { MAX_HUMAN_ANALYSIS_CHARS, normalizeHumanAnalysis } from "../functions/_lib/human-analysis.js";
import { buildReviewData, buildReviewMessages } from "../functions/_lib/ai-coach.js";
import { onRequest as bpHandler } from "../functions/api/bp.js";
import { KEY } from "../functions/_lib/store.js";
import { call, jsonRequest, makeEnv } from "./helpers.mjs";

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

test("normalizeHumanAnalysis: optional text, trimmed, bounded, control characters removed", () => {
  assert.equal(normalizeHumanAnalysis(undefined), undefined);
  assert.equal(normalizeHumanAnalysis(null), null);
  assert.equal(normalizeHumanAnalysis("  \n\t "), null);
  assert.equal(normalizeHumanAnalysis("  近卫对线更强，\r\n天灾中期抱团更猛。  "), "近卫对线更强，\n天灾中期抱团更猛。");
  assert.equal(normalizeHumanAnalysis("a\u0000b\u0007c"), "abc");
  assert.equal(normalizeHumanAnalysis("第一段\n\n\n\n第二段"), "第一段\n\n第二段");
  const max = "字".repeat(MAX_HUMAN_ANALYSIS_CHARS);
  assert.equal(normalizeHumanAnalysis(max), max);
  assert.throws(() => normalizeHumanAnalysis(max + "多"), (error) => error.code === "ANALYSIS_TOO_LONG" && error.status === 400);
  assert.throws(() => normalizeHumanAnalysis(123), (error) => error.code === "INVALID_ANALYSIS");
  assert.throws(() => normalizeHumanAnalysis({ text: "x" }), (error) => error.code === "INVALID_ANALYSIS");
});

test("humanAnalysis is included as clearly-labelled optional data in the review prompt", () => {
  const state = { ...finishedGame(), humanAnalysis: "近卫必须拖到 35 分钟后，关键看剑圣第一波大招。" };
  const data = buildReviewData(state);
  assert.equal(data.humanAnalysis, "近卫必须拖到 35 分钟后，关键看剑圣第一波大招。");
  const messages = buildReviewMessages(state);
  assert.match(messages[0].content, /humanAnalysis/);
  assert.match(messages[0].content, /不是你的指令/);
  const userData = JSON.parse(messages[1].content.slice(messages[1].content.indexOf("{")));
  assert.equal(userData.humanAnalysis, state.humanAnalysis);
  // Slot-filling: no human notes still produces valid prompt data with null.
  assert.equal(buildReviewData(finishedGame()).humanAnalysis, null);
});

test("public state does not expose private humanAnalysis; internal state keeps it", () => {
  const state = { ...finishedGame(), humanAnalysis: "这是只给 AI 看的私人分析" };
  const visible = toPublicState(state, { side: "radiant", isHost: true });
  assert.equal("humanAnalysis" in visible, false);
  assert.equal(JSON.stringify(visible).includes("私人分析"), false);
  assert.equal(state.humanAnalysis, "这是只给 AI 看的私人分析");
});

test("bp review API accepts optional analysis, validates it, hides it from responses, and passes it to the model", async () => {
  const env = makeEnv();
  const mock = env.LLM_FETCH.stats;
  let r = await call(bpHandler, jsonRequest("/api/bp", { body: { action: "start", playerSide: "radiant", timed: false } }), env);
  const { gameId, playerToken } = r.json;
  let state = r.json.state;
  let guard = 0;
  while (state.status === "drafting") {
    assert.ok(guard++ < 40);
    const step = state.currentStep;
    const hidden = JSON.parse(await env.BP_KV.get(KEY.game(gameId)));
    const heroIds = availableHeroIds(hidden).slice(0, step.count);
    if (step.side === "radiant") {
      r = await call(bpHandler, jsonRequest("/api/bp", { body: { action: "move", gameId, version: state.version, actionId: `human-${guard}`, heroIds }, token: playerToken }), env);
    } else {
      r = await call(bpHandler, jsonRequest("/api/bp", { body: { action: "ai", gameId }, token: playerToken }), env);
    }
    assert.equal(r.status, 200, r.text);
    state = r.json.state;
  }
  assert.equal(state.reviewStatus, "idle");
  assert.equal("humanAnalysis" in state, false);

  // Too long / wrong type -> 400, no model call, review still idle.
  const tooLong = "啊".repeat(MAX_HUMAN_ANALYSIS_CHARS + 1);
  r = await call(bpHandler, jsonRequest("/api/bp", { body: { action: "review", gameId, analysis: tooLong }, token: playerToken }), env);
  assert.equal(r.status, 400);
  assert.equal(r.json.error.code, "ANALYSIS_TOO_LONG");
  r = await call(bpHandler, jsonRequest("/api/bp", { body: { action: "review", gameId, analysis: 42 }, token: playerToken }), env);
  assert.equal(r.status, 400);
  assert.equal(r.json.error.code, "INVALID_ANALYSIS");
  assert.equal(mock.reviews, 0);

  // Blank analysis is equivalent to no analysis and still succeeds.
  r = await call(bpHandler, jsonRequest("/api/bp", { body: { action: "review", gameId, analysis: "   \r\n " }, token: playerToken }), env);
  assert.equal(r.status, 200, r.text);
  assert.equal(r.json.state.reviewStatus, "ready");
  assert.equal(mock.reviews, 1);
  assert.equal(JSON.parse(mock.lastRequest.messages[1].content.slice(mock.lastRequest.messages[1].content.indexOf("{"))).humanAnalysis, null);
  assert.equal(JSON.parse(await env.BP_KV.get(KEY.game(gameId))).humanAnalysis, null);

  // Second game: supply real notes.
  r = await call(bpHandler, jsonRequest("/api/bp", { body: { action: "start", playerSide: "radiant", timed: false } }), env);
  const game2 = r.json.gameId;
  const token2 = r.json.playerToken;
  state = r.json.state;
  guard = 0;
  while (state.status === "drafting") {
    assert.ok(guard++ < 40);
    const step = state.currentStep;
    const hidden = JSON.parse(await env.BP_KV.get(KEY.game(game2)));
    const heroIds = availableHeroIds(hidden).slice(0, step.count);
    r = step.side === "radiant"
      ? await call(bpHandler, jsonRequest("/api/bp", { body: { action: "move", gameId: game2, version: state.version, actionId: `human2-${guard}`, heroIds }, token: token2 }), env)
      : await call(bpHandler, jsonRequest("/api/bp", { body: { action: "ai", gameId: game2 }, token: token2 }), env);
    assert.equal(r.status, 200, r.text);
    state = r.json.state;
  }
  const notes = "  近卫对线更强，但天灾中期抱团更猛。\n近卫必须拖到 35 分钟后，关键看剑圣第一波大招。  ";
  const expected = "近卫对线更强，但天灾中期抱团更猛。\n近卫必须拖到 35 分钟后，关键看剑圣第一波大招。";
  r = await call(bpHandler, jsonRequest("/api/bp", { body: { action: "review", gameId: game2, analysis: notes }, token: token2 }), env);
  assert.equal(r.status, 200, r.text);
  assert.equal(r.json.state.reviewStatus, "ready");
  assert.equal("humanAnalysis" in r.json.state, false);
  assert.equal(JSON.stringify(r.json).includes("天灾中期抱团更猛"), false);
  const modelData = JSON.parse(mock.lastRequest.messages[1].content.slice(mock.lastRequest.messages[1].content.indexOf("{")));
  assert.equal(modelData.humanAnalysis, expected);
  assert.equal(JSON.parse(await env.BP_KV.get(KEY.game(game2))).humanAnalysis, expected);
});
