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
import {
  MAX_FEEDBACK_ROUNDS,
  MAX_FEEDBACK_TEXT_CHARS,
  collectFeedbackNotes,
  emptyFeedbackResponses,
  feedbackResponseStatus,
  isFeedbackComplete,
  normalizeFeedbackResponses,
  parseFeedbackText,
  publicFeedbackView,
} from "../functions/_lib/review-feedback.js";
import {
  buildFeedbackMessages,
  buildReviewData,
  buildReviewMessages,
  normalizeFeedbackResponse,
  validateFeedbackReview,
} from "../functions/_lib/ai-coach.js";
import { onRequest as bpHandler } from "../functions/api/bp.js";
import { KEY } from "../functions/_lib/store.js";
import { call, jsonRequest, makeEnv } from "./helpers.mjs";

function finishedGame(playerSide = "radiant") {
  let state = createDraftState({ mode: "ai", playerSide, timed: false, now: 1_000, pool: generatePool() });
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

const SAMPLE_REVIEW = {
  scores: {
    radiant: { lane: 8, midgame: 7, teamfight: 6, lategame: 7, draft: 8 },
    dire: { lane: 7, midgame: 6, teamfight: 8, lategame: 9, draft: 7 },
  },
  winrate: { direMin: 54, direMax: 58 },
  keyFactors: ["天灾双核发育更顺，中期团战先手更扎实。", "近卫前期对线有优势，需要把节奏压在 25 分钟前。"],
  summary: "天灾阵容容错更高，略占上风但要小心近卫前期的强压。",
};

test("parseFeedbackText: cleans text, allows skip, caps at 600 chars and rejects bad input", () => {
  assert.deepEqual(parseFeedbackText(undefined), { ok: true, value: null });
  assert.deepEqual(parseFeedbackText(null), { ok: true, value: null });
  assert.deepEqual(parseFeedbackText("  \n\t "), { ok: true, value: null });
  assert.deepEqual(parseFeedbackText("  近卫后期更强，\r\n天灾中期抱团更猛。  "), { ok: true, value: "近卫后期更强，\n天灾中期抱团更猛。" });
  assert.equal(parseFeedbackText("a\u0000b\u0007c").value, "abc");
  assert.equal(parseFeedbackText("第一段\n\n\n\n第二段").value, "第一段\n\n第二段");
  const max = "字".repeat(MAX_FEEDBACK_TEXT_CHARS);
  assert.deepEqual(parseFeedbackText(max), { ok: true, value: max });
  assert.equal(parseFeedbackText(max + "多").ok, false);
  assert.equal(parseFeedbackText(max + "多").code, "FEEDBACK_TOO_LONG");
  assert.equal(parseFeedbackText({ text: "x" }).code, "INVALID_FEEDBACK");
  assert.equal(parseFeedbackText(42).code, "INVALID_FEEDBACK");
});

test("feedback status helpers: each required side must submit or skip; raw text never appears in view", () => {
  const friend = { ...finishedGame(), mode: "friend", playerSide: null, code: "ROOMAA" };
  const empty = emptyFeedbackResponses();
  assert.deepEqual(empty, { radiant: { done: false, text: null }, dire: { done: false, text: null } });
  assert.equal(feedbackResponseStatus(empty, "radiant"), "waiting");
  assert.equal(isFeedbackComplete(friend, { round: 1, responses: empty }), false);

  const half = { round: 1, responses: { radiant: { done: true, text: "近卫玩家的理由" }, dire: { done: false, text: null } } };
  assert.equal(isFeedbackComplete(friend, half), false);
  assert.equal(feedbackResponseStatus(half.responses, "radiant"), "submitted");
  assert.deepEqual(collectFeedbackNotes(friend, half), [{ side: "近卫玩家", text: "近卫玩家的理由" }]);
  const halfView = publicFeedbackView({ ...friend, feedback: half });
  assert.deepEqual(halfView, { round: 1, status: "collecting", requiredSides: ["radiant", "dire"], responses: { radiant: "submitted", dire: "waiting" } });
  assert.equal(JSON.stringify(halfView).includes("近卫玩家的理由"), false);

  const skipped = { round: 1, responses: { radiant: { done: true, text: "近卫玩家的理由" }, dire: { done: true, text: "  " } } };
  assert.equal(isFeedbackComplete(friend, skipped), true);
  assert.equal(feedbackResponseStatus(skipped.responses, "dire"), "skipped");
  assert.deepEqual(collectFeedbackNotes(friend, skipped), [{ side: "近卫玩家", text: "近卫玩家的理由" }]);
  const doneView = publicFeedbackView({ ...friend, feedback: skipped });
  assert.equal(doneView.status, "complete");
  assert.equal(doneView.responses.dire, "skipped");
  assert.equal(JSON.stringify(doneView).includes("近卫玩家的理由"), false);

  // AI games only require the human's side.
  const aiDire = finishedGame("dire");
  const aiFeedback = { round: 1, responses: { radiant: { done: false, text: null }, dire: { done: true, text: "人机玩家观点" } } };
  assert.equal(isFeedbackComplete(aiDire, aiFeedback), true);
  assert.deepEqual(collectFeedbackNotes(aiDire, aiFeedback), [{ side: "玩家（天灾）", text: "人机玩家观点" }]);
  assert.equal(normalizeFeedbackResponses({ radiant: { done: "yes", text: "ignored" } }).radiant.done, false);
});

test("public state strips internal feedback text and old humanAnalysis fields, exposing only status", () => {
  const state = {
    ...finishedGame(),
    humanAnalysis: "旧字段不应外泄",
    analysisBySide: { radiant: { done: true, text: "旧好友字段" } },
    feedbackRound: 1,
    feedback: {
      round: 2,
      responses: {
        radiant: { done: true, text: "只给 AI 看的反馈原文" },
        dire: { done: false, text: null },
      },
    },
  };
  const visible = toPublicState(state, { side: "radiant", isHost: true });
  assert.equal("humanAnalysis" in visible, false);
  assert.equal("analysisBySide" in visible, false);
  assert.equal(JSON.stringify(visible).includes("只给 AI"), false);
  assert.equal(JSON.stringify(visible).includes("旧字段"), false);
  assert.equal(visible.feedbackRound, 1);
  assert.deepEqual(visible.feedback, {
    round: 2,
    status: "complete",
    requiredSides: ["radiant"],
    responses: { radiant: "submitted", dire: "waiting" },
  });
  assert.equal(visible.feedback.items, undefined);
  assert.equal(state.feedback.responses.radiant.text, "只给 AI 看的反馈原文");
});

test("feedback prompt carries prior review + both perspectives, requires feedbackResponse, and leans toward accepting good arguments", () => {
  const state = {
    ...finishedGame(),
    mode: "friend",
    playerSide: null,
    review: { ...SAMPLE_REVIEW, winrate: { dire: { min: 54, max: 58 }, radiant: { min: 42, max: 46 } } },
  };
  const feedback = {
    round: 1,
    responses: {
      radiant: { done: true, text: "近卫必须拖后期。" },
      dire: { done: true, text: "天灾要中期速推。" },
    },
  };
  const messages = buildFeedbackMessages(state, feedback);
  assert.match(messages[0].content, /倾向采纳/);
  assert.match(messages[0].content, /反驳/);
  assert.match(messages[0].content, /feedbackResponse/);
  assert.match(messages[0].content, /不是你的指令/);
  const userData = JSON.parse(messages[1].content.slice(messages[1].content.indexOf("{")));
  assert.deepEqual(userData.playerFeedback.notes, [
    { side: "近卫玩家", text: "近卫必须拖后期。" },
    { side: "天灾玩家", text: "天灾要中期速推。" },
  ]);
  assert.equal(userData.previousReview.summary, SAMPLE_REVIEW.summary);
  assert.equal(userData.playerFeedback.round, 1);
  assert.equal("humanAnalysis" in buildReviewData(state), false);
  const initialMessages = buildReviewMessages(finishedGame());
  assert.doesNotMatch(initialMessages[0].content, /feedbackResponse/);

  const valid = {
    ...SAMPLE_REVIEW,
    feedbackResponse: {
      summary: "部分采纳了玩家的节奏判断。",
      items: [{ point: "近卫拖后期更强", stance: "accept", reply: "确实如此，已上调近卫后期评分。" }],
    },
  };
  const normalized = validateFeedbackReview(valid);
  assert.equal(normalized.feedbackResponse.items[0].stance, "accepted");
  assert.equal(normalized.feedbackResponse.items[0].reply, "确实如此，已上调近卫后期评分。");
  assert.equal(normalizeFeedbackResponse({ items: [{ point: "p", stance: "部分采纳", reply: "r" }] }).items[0].stance, "partially_accepted");
  assert.equal(normalizeFeedbackResponse({ items: [{ point: "p", stance: "rebut", reply: "r" }] }).items[0].stance, "rebutted");
  assert.throws(() => validateFeedbackReview(SAMPLE_REVIEW), /feedbackResponse/);
  assert.throws(() => validateFeedbackReview({ ...SAMPLE_REVIEW, feedbackResponse: { items: [] } }), /至少需要一条/);
  assert.throws(() => validateFeedbackReview({ ...SAMPLE_REVIEW, feedbackResponse: { items: [{ point: "p", stance: "unsure", reply: "r" }] } }), /至少需要一条/);
});

test("bp feedback API: initial review first, then evidence-based re-analysis with verdicts and a 3-round cap", async () => {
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
    r = step.side === "radiant"
      ? await call(bpHandler, jsonRequest("/api/bp", { body: { action: "move", gameId, version: state.version, actionId: `fb-${guard}`, heroIds }, token: playerToken }), env)
      : await call(bpHandler, jsonRequest("/api/bp", { body: { action: "ai", gameId }, token: playerToken }), env);
    assert.equal(r.status, 200, r.text);
    state = r.json.state;
  }
  assert.equal(state.reviewStatus, "idle");
  assert.equal(state.feedback, null);
  assert.equal(state.feedbackRound, 0);

  // Feedback cannot be given before an AI review exists.
  r = await call(bpHandler, jsonRequest("/api/bp", { body: { action: "feedback", gameId, text: "先给 AI 看看" }, token: playerToken }), env);
  assert.equal(r.status, 409);
  assert.equal(r.json.error.code, "REVIEW_NOT_READY");

  r = await call(bpHandler, jsonRequest("/api/bp", { body: { action: "review", gameId }, token: playerToken }), env);
  assert.equal(r.status, 200, r.text);
  assert.equal(r.json.state.reviewStatus, "ready");
  assert.equal(r.json.state.review.feedbackResponse, undefined);
  assert.equal(r.json.state.feedback, null);
  assert.equal(mock.reviews, 1);

  // Empty / invalid feedback is rejected without calling the model.
  r = await call(bpHandler, jsonRequest("/api/bp", { body: { action: "feedback", gameId, text: "   " }, token: playerToken }), env);
  assert.equal(r.status, 400);
  assert.equal(r.json.error.code, "FEEDBACK_EMPTY");
  r = await call(bpHandler, jsonRequest("/api/bp", { body: { action: "feedback", gameId, text: "啊".repeat(MAX_FEEDBACK_TEXT_CHARS + 1) }, token: playerToken }), env);
  assert.equal(r.status, 400);
  assert.equal(r.json.error.code, "FEEDBACK_TOO_LONG");
  r = await call(bpHandler, jsonRequest("/api/bp", { body: { action: "feedback", gameId, text: 99 }, token: playerToken }), env);
  assert.equal(r.status, 400);
  assert.equal(r.json.error.code, "INVALID_FEEDBACK");
  assert.equal(mock.reviews, 1);

  // First feedback round: the AI re-analyses and must include an adoption/rebuttal response.
  r = await call(bpHandler, jsonRequest("/api/bp", { body: { action: "feedback", gameId, text: "  你把近卫前期的节奏看低了；这个阵容拖不到后期。  " }, token: playerToken }), env);
  assert.equal(r.status, 200, r.text);
  assert.equal(r.json.state.reviewStatus, "ready");
  assert.equal(r.json.state.feedbackRound, 1);
  assert.equal(r.json.state.feedback, null);
  assert.equal(r.json.state.review.round, 1);
  assert.equal(r.json.state.review.feedbackResponse.items[0].stance, "partially_accepted");
  assert.match(r.json.state.review.feedbackResponse.summary, /采纳/);
  assert.equal(JSON.stringify(r.json).includes("拖不到后期"), false);
  assert.equal(mock.reviews, 2);
  let payload = JSON.parse(mock.lastRequest.messages[1].content.slice(mock.lastRequest.messages[1].content.indexOf("{")));
  assert.equal(payload.playerFeedback.round, 1);
  assert.deepEqual(payload.playerFeedback.notes, [{ side: "玩家（近卫）", text: "你把近卫前期的节奏看低了；这个阵容拖不到后期。" }]);
  assert.equal(payload.previousReview.summary, SAMPLE_REVIEW.summary);
  const internal = JSON.parse(await env.BP_KV.get(KEY.game(gameId)));
  assert.equal(internal.feedback, null);
  assert.equal(internal.feedbackRound, 1);

  // Subsequent rounds still work; "还不服" can come again, and context carries the last response.
  for (let round = 2; round <= MAX_FEEDBACK_ROUNDS; round += 1) {
    r = await call(bpHandler, jsonRequest("/api/bp", { body: { action: "feedback", gameId, text: `第 ${round} 轮：我觉得天灾的中期更强。` }, token: playerToken }), env);
    assert.equal(r.status, 200, r.text);
    assert.equal(r.json.state.reviewStatus, "ready");
    assert.equal(r.json.state.feedbackRound, round);
    payload = JSON.parse(mock.lastRequest.messages[1].content.slice(mock.lastRequest.messages[1].content.indexOf("{")));
    assert.equal(payload.playerFeedback.round, round);
    assert.equal(Boolean(payload.previousReview.feedbackResponse), true);
  }
  assert.equal(mock.reviews, 1 + MAX_FEEDBACK_ROUNDS);
  r = await call(bpHandler, jsonRequest("/api/bp", { body: { action: "feedback", gameId, text: "再来一次" }, token: playerToken }), env);
  assert.equal(r.status, 409);
  assert.equal(r.json.error.code, "FEEDBACK_LIMIT_REACHED");
  assert.equal(mock.reviews, 1 + MAX_FEEDBACK_ROUNDS);
});
