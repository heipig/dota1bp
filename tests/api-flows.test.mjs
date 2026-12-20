import test from "node:test";
import assert from "node:assert/strict";
import { onRequest as bpHandler } from "../functions/api/bp.js";
import { onRequest as roomHandler } from "../functions/api/room.js";
import { onRequest as redeemHandler } from "../functions/api/redeem.js";
import { availableHeroIds } from "../functions/_lib/bp-engine.js";
import { KEY } from "../functions/_lib/store.js";
import { hashRedeemCore } from "../functions/_lib/redeem-code.js";
import { call, jsonRequest, makeEnv } from "./helpers.mjs";

async function internal(env, key) {
  return JSON.parse(await env.BP_KV.get(key));
}

async function overwrite(env, key, value) {
  await env.BP_KV.put(key, JSON.stringify(value));
}

test("AI game: start → alternating moves and AI turns → finish → cached LLM review", async () => {
  const env = makeEnv();
  const mock = env.LLM_FETCH.stats;
  let r = await call(bpHandler, jsonRequest("/api/bp", { body: { action: "start", playerSide: "radiant", timed: false } }), env);
  assert.equal(r.status, 200, r.text);
  const { gameId, playerToken, state: start } = r.json;
  assert.equal(start.pool.length, 28);
  assert.equal(start.currentStep.label, "近卫 Ban 1");
  assert.equal(start.turnDeadline, null);
  assert.equal("seats" in start, false);
  assert.equal("tokenHash" in start, false);
  assert.equal(JSON.stringify(start).includes(playerToken), false);
  let state = start;

  // Not the AI's turn: calling ai must be a no-op and must not spend a model call.
  r = await call(bpHandler, jsonRequest("/api/bp", { body: { action: "ai", gameId }, token: playerToken }), env);
  assert.equal(r.status, 200);
  assert.equal(r.json.state.version, state.version);
  assert.equal(mock.decisions, 0);

  // Review before finishing is rejected.
  r = await call(bpHandler, jsonRequest("/api/bp", { body: { action: "review", gameId }, token: playerToken }), env);
  assert.equal(r.status, 409);
  assert.equal(r.json.error.code, "NOT_FINISHED");

  let guard = 0;
  let firstMoveBody = null;
  while (state.status === "drafting") {
    assert.ok(guard++ < 40, "game should finish well before 40 calls");
    const step = state.currentStep;
    if (step.side === "radiant") {
      const hidden = await internal(env, KEY.game(gameId));
      const heroIds = availableHeroIds(hidden).slice(0, step.count);
      const body = { action: "move", gameId, version: state.version, actionId: `test-move-${guard}`, heroIds };
      r = await call(bpHandler, jsonRequest("/api/bp", { body, token: playerToken }), env);
      assert.equal(r.status, 200, r.text);
      if (!firstMoveBody) firstMoveBody = { body, before: state };
      state = r.json.state;
      assert.equal(state.actions.at(-1).actor, "player");
    } else {
      const before = mock.decisions;
      r = await call(bpHandler, jsonRequest("/api/bp", { body: { action: "ai", gameId }, token: playerToken }), env);
      assert.equal(r.status, 200, r.text);
      assert.equal(mock.decisions, before + 1);
      state = r.json.state;
      const action = state.actions.at(-1);
      assert.equal(action.actor, "ai");
      assert.equal(action.source, "model");
      assert.equal(action.comments.length, action.heroIds.length);
      assert.ok(action.comments.every((comment) => comment.length > 0));
    }
  }
  assert.equal(state.status, "finished");
  assert.equal(state.actions.length, 10);
  assert.equal(state.actions.reduce((n, a) => n + a.heroIds.length, 0), 14);
  assert.equal(new Set(state.actions.flatMap((a) => a.heroIds)).size, 14);
  assert.equal(state.currentStep, null);
  assert.equal(state.reviewStatus, "idle");

  // Replaying an already-applied actionId is idempotent even though the version is now stale.
  r = await call(bpHandler, jsonRequest("/api/bp", { body: firstMoveBody.body, token: playerToken }), env);
  assert.equal(r.status, 200);
  assert.equal(r.json.state.version, state.version);

  // Stale version with a new actionId gets a 409 plus the fresh state for client resync.
  r = await call(bpHandler, jsonRequest("/api/bp", { body: { action: "move", gameId, version: 1, actionId: "stale-new", heroIds: [state.pool[0]] }, token: playerToken }), env);
  assert.equal(r.status, 409);
  assert.ok(["STALE_STATE", "NOT_DRAFTING"].includes(r.json.error.code));

  // Review: one call, cached on retry, strict complementary ranges and server-computed totals.
  r = await call(bpHandler, jsonRequest("/api/bp", { body: { action: "review", gameId }, token: playerToken }), env);
  assert.equal(r.status, 200, r.text);
  state = r.json.state;
  assert.equal(state.reviewStatus, "ready");
  assert.equal(state.review.scores.radiant.total, 36);
  assert.equal(state.review.scores.dire.total, 37);
  assert.deepEqual(state.review.winrate.dire, { min: 54, max: 58 });
  assert.deepEqual(state.review.winrate.radiant, { min: 42, max: 46 });
  assert.equal(state.review.favored, "dire");
  assert.equal(state.review.keyFactors.length, 2);
  assert.ok(state.review.summary.length > 0);
  const generatedAt = state.review.generatedAt;
  const reviewsBefore = mock.reviews;
  r = await call(bpHandler, jsonRequest("/api/bp", { body: { action: "review", gameId }, token: playerToken }), env);
  assert.equal(r.status, 200);
  assert.equal(r.json.state.review.generatedAt, generatedAt);
  assert.equal(mock.reviews, reviewsBefore);

  // A token for a different player cannot read this game.
  r = await call(bpHandler, jsonRequest(`/api/bp?gameId=${gameId}`, { method: "GET", token: "wrong-token" }), env);
  assert.equal(r.status, 403);
});

test("AI game: invalid hero, wrong count and non-player access are rejected", async () => {
  const env = makeEnv();
  let r = await call(bpHandler, jsonRequest("/api/bp", { body: { action: "start", playerSide: "radiant", timed: false } }), env);
  const { gameId, playerToken, state } = r.json;
  r = await call(bpHandler, jsonRequest("/api/bp", { body: { action: "move", gameId, version: state.version, actionId: "bad-1", heroIds: ["not-a-real-hero"] }, token: playerToken }), env);
  assert.equal(r.status, 409);
  assert.equal(r.json.error.code, "HERO_UNAVAILABLE");
  r = await call(bpHandler, jsonRequest("/api/bp", { body: { action: "move", gameId, version: state.version, actionId: "bad-2", heroIds: [] }, token: playerToken }), env);
  assert.equal(r.status, 400);
  assert.equal(r.json.error.code, "BAD_COUNT");
  r = await call(bpHandler, jsonRequest("/api/bp", { body: { action: "move", gameId, version: state.version, actionId: "bad-3", heroIds: [state.pool[0]] } }), env);
  assert.equal(r.status, 401);
  assert.equal(r.json.error.code, "PLAYER_TOKEN_REQUIRED");
});

test("AI timed game: expired player round auto-picks on next read, AI round has no deadline", async () => {
  const env = makeEnv();
  let r = await call(bpHandler, jsonRequest("/api/bp", { body: { action: "start", playerSide: "radiant", timed: true } }), env);
  const { gameId, playerToken, state } = r.json;
  assert.ok(state.turnDeadline > Date.now() - 1000);
  const hidden = await internal(env, KEY.game(gameId));
  hidden.turnDeadline = Date.now() - 500;
  await overwrite(env, KEY.game(gameId), hidden);

  r = await call(bpHandler, jsonRequest(`/api/bp?gameId=${gameId}`, { method: "GET", token: playerToken }), env);
  assert.equal(r.status, 200, r.text);
  const after = r.json.state;
  assert.equal(after.turnIndex, 1);
  assert.equal(after.actions[0].actor, "timeout");
  assert.equal(after.actions[0].heroIds.length, 1);
  assert.equal(after.turnDeadline, null);
  assert.equal(after.currentStep.side, "dire");

  r = await call(bpHandler, jsonRequest("/api/bp", { body: { action: "ai", gameId }, token: playerToken }), env);
  assert.equal(r.status, 200, r.text);
  assert.equal(r.json.state.turnIndex, 2);
  assert.ok(r.json.state.turnDeadline > Date.now());
  assert.equal(r.json.state.actions.at(-1).comments.length, 1);
});

test("AI game: when the model is down, the AI still acts with a labelled fallback + rule comments", async () => {
  let tries = 0;
  const env = makeEnv({
    LLM_FETCH: async () => {
      tries += 1;
      throw new Error("simulated network outage");
    },
  });
  let r = await call(bpHandler, jsonRequest("/api/bp", { body: { action: "start", playerSide: "dire", timed: false } }), env);
  const { gameId, playerToken, state } = r.json;
  assert.equal(state.currentStep.side, "radiant");
  assert.equal(state.turnDeadline, null);
  r = await call(bpHandler, jsonRequest("/api/bp", { body: { action: "ai", gameId }, token: playerToken }), env);
  assert.equal(r.status, 200, r.text);
  const action = r.json.state.actions[0];
  assert.equal(action.actor, "ai");
  assert.equal(action.source, "fallback");
  assert.equal(action.heroIds.length, 1);
  assert.equal(action.comments.length, 1);
  assert.ok(action.comments[0].length > 0);
  assert.equal(tries, 1);
});

test("friend room: create → join → host start → moves → finish → review, polling guest sees result", async () => {
  const env = makeEnv();
  const mock = env.LLM_FETCH.stats;
  let r = await call(roomHandler, jsonRequest("/api/room", { body: { action: "create", side: "radiant", timed: true } }), env);
  assert.equal(r.status, 200, r.text);
  const { roomCode, playerToken: hostToken } = r.json;
  assert.match(roomCode, /^[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{6}$/);
  assert.equal(r.json.state.status, "waiting");
  assert.equal(r.json.state.you.side, "radiant");
  assert.equal(r.json.state.you.isHost, true);
  assert.equal(r.json.state.currentStep, null);
  assert.equal(r.json.state.turnDeadline, null);
  assert.equal(JSON.stringify(r.json.state).includes(hostToken), false);
  assert.equal("tokenHash" in r.json.state, false);

  r = await call(roomHandler, jsonRequest("/api/room", { body: { action: "join", code: roomCode } }), env);
  assert.equal(r.status, 200, r.text);
  const { playerToken: guestToken } = r.json;
  let state = r.json.state;
  assert.equal(state.status, "ready");
  assert.equal(state.you.side, "dire");
  assert.equal(state.you.isHost, false);
  assert.deepEqual(state.players, { radiant: true, dire: true });
  assert.equal(JSON.stringify(state).includes(guestToken), false);

  // Third player cannot join; existing tokens can re-open their seat.
  r = await call(roomHandler, jsonRequest("/api/room", { body: { action: "join", code: roomCode } }), env);
  assert.equal(r.status, 409);
  assert.equal(r.json.error.code, "ROOM_FULL");
  r = await call(roomHandler, jsonRequest("/api/room", { body: { action: "join", code: roomCode }, token: hostToken }), env);
  assert.equal(r.status, 200);
  assert.equal(r.json.side, "radiant");

  // Guest cannot start; host can, and the first (radiant) timed round gets a deadline.
  r = await call(roomHandler, jsonRequest("/api/room", { body: { action: "start", code: roomCode }, token: guestToken }), env);
  assert.equal(r.status, 403);
  assert.equal(r.json.error.code, "HOST_ONLY");
  r = await call(roomHandler, jsonRequest("/api/room", { body: { action: "start", code: roomCode }, token: hostToken }), env);
  assert.equal(r.status, 200, r.text);
  state = r.json.state;
  assert.equal(state.status, "drafting");
  assert.equal(state.currentStep.side, "radiant");
  assert.ok(state.turnDeadline > r.json.serverNow);

  const tokens = { radiant: hostToken, dire: guestToken };
  let guard = 0;
  while (state.status === "drafting") {
    assert.ok(guard++ < 20);
    const step = state.currentStep;
    const hidden = await internal(env, KEY.room(roomCode));
    const heroIds = availableHeroIds(hidden).slice(0, step.count);
    r = await call(
      roomHandler,
      jsonRequest("/api/room", { body: { action: "move", code: roomCode, version: state.version, actionId: `friend-${guard}`, heroIds }, token: tokens[step.side] }),
      env,
    );
    assert.equal(r.status, 200, r.text);
    state = r.json.state;
    if (state.status === "drafting") assert.ok(state.currentStep?.side);
    // The other player sees the authoritative state on the next poll, and cannot move out of turn.
    if (state.status === "drafting") {
      const other = state.currentStep.side === "radiant" ? "dire" : "radiant";
      const poll = await call(roomHandler, jsonRequest(`/api/room?code=${roomCode}`, { method: "GET", token: tokens[other] }), env);
      assert.equal(poll.status, 200);
      assert.equal(poll.json.state.version, state.version);
      const bad = await call(roomHandler, jsonRequest("/api/room", { body: { action: "move", code: roomCode, version: state.version, actionId: `oops-${guard}`, heroIds: [state.pool[0]] }, token: tokens[other] }), env);
      assert.equal(bad.status, 409);
      assert.ok(["NOT_YOUR_TURN", "HERO_UNAVAILABLE", "BAD_COUNT"].includes(bad.json.error.code));
    }
  }
  assert.equal(state.status, "finished");
  assert.equal(state.actions.length, 10);
  assert.equal(state.reviewStatus, "idle");
  assert.equal(state.feedback, null);
  assert.equal(state.feedbackRound, 0);

  // Feedback is only accepted after an AI review exists.
  r = await call(roomHandler, jsonRequest("/api/room", { body: { action: "feedback", code: roomCode, version: state.version, text: "先给 AI 看看" }, token: hostToken }), env);
  assert.equal(r.status, 409);
  assert.equal(r.json.error.code, "REVIEW_NOT_READY");

  // The initial review starts directly — no pre-review analysis dialog anymore.
  r = await call(roomHandler, jsonRequest("/api/room", { body: { action: "review", code: roomCode }, token: hostToken }), env);
  assert.equal(r.status, 200, r.text);
  state = r.json.state;
  assert.equal(state.reviewStatus, "ready");
  assert.equal(state.review.scores.dire.total, 37);
  assert.equal(state.feedback, null);
  assert.equal(state.feedbackRound, 0);
  assert.equal(mock.reviews, 1);
  const initialGeneratedAt = state.review.generatedAt;

  // Empty / stale first feedback is rejected.
  r = await call(roomHandler, jsonRequest("/api/room", { body: { action: "feedback", code: roomCode, version: state.version, text: "   " }, token: hostToken }), env);
  assert.equal(r.status, 400);
  assert.equal(r.json.error.code, "FEEDBACK_EMPTY");
  r = await call(roomHandler, jsonRequest("/api/room", { body: { action: "feedback", code: roomCode, version: state.version - 1, text: "过期请求" }, token: hostToken }), env);
  assert.equal(r.status, 409);
  assert.equal(r.json.error.code, "STALE_STATE");
  assert.equal(r.json.state.feedback, null);

  // Round 1: the host pushes back; the review is NOT re-run until the guest also responds (or skips).
  const hostNote = "好友反馈：近卫要拖到 35 分钟后，别和天灾打中期。";
  r = await call(roomHandler, jsonRequest("/api/room", { body: { action: "feedback", code: roomCode, version: state.version, text: `  ${hostNote}  ` }, token: hostToken }), env);
  assert.equal(r.status, 200, r.text);
  state = r.json.state;
  assert.equal(state.reviewStatus, "ready");
  assert.equal(state.review.generatedAt, initialGeneratedAt);
  assert.equal(mock.reviews, 1);
  assert.equal(state.feedbackRound, 0);
  assert.deepEqual(state.feedback, {
    round: 1,
    status: "collecting",
    requiredSides: ["radiant", "dire"],
    responses: { radiant: "submitted", dire: "waiting" },
  });
  assert.equal(JSON.stringify(r.json).includes("别和天灾打中期"), false);
  r = await call(roomHandler, jsonRequest(`/api/room?code=${roomCode}`, { method: "GET", token: guestToken }), env);
  assert.equal(r.status, 200);
  assert.equal(r.json.state.feedback.responses.dire, "waiting");
  assert.equal(JSON.stringify(r.json).includes("别和天灾打中期"), false);
  // Calling review while feedback is collecting keeps the cached initial review, no model call.
  r = await call(roomHandler, jsonRequest("/api/room", { body: { action: "review", code: roomCode }, token: guestToken }), env);
  assert.equal(r.status, 200);
  assert.equal(mock.reviews, 1);

  const guestNote = "天灾反馈：中期抱团直接推，不给近卫拖后期的机会。";
  r = await call(roomHandler, jsonRequest("/api/room", { body: { action: "feedback", code: roomCode, version: state.version, text: guestNote }, token: guestToken }), env);
  assert.equal(r.status, 200, r.text);
  state = r.json.state;
  assert.equal(state.reviewStatus, "ready");
  assert.equal(state.feedbackRound, 1);
  assert.equal(state.feedback, null);
  assert.equal(state.review.round, 1);
  assert.equal(state.review.feedbackResponse.items[0].stance, "partially_accepted");
  assert.equal(state.review.scores.dire.total, 37);
  assert.equal(mock.reviews, 2);
  assert.equal(JSON.stringify(r.json).includes("别和天灾打中期"), false);
  assert.equal(JSON.stringify(r.json).includes("中期抱团直接推"), false);
  const firstFeedbackPayload = JSON.parse(mock.lastRequest.messages[1].content.slice(mock.lastRequest.messages[1].content.indexOf("{")));
  assert.equal(firstFeedbackPayload.playerFeedback.round, 1);
  assert.deepEqual(firstFeedbackPayload.playerFeedback.notes, [
    { side: "近卫玩家", text: hostNote },
    { side: "天灾玩家", text: guestNote },
  ]);
  assert.equal(firstFeedbackPayload.previousReview.summary, "天灾阵容容错更高，略占上风但要小心近卫前期的强压。");
  let hiddenAfter = await internal(env, KEY.room(roomCode));
  assert.equal(hiddenAfter.feedback, null);
  assert.equal(hiddenAfter.feedbackRound, 1);

  // Round 2: host submits, guest skips (empty text) — only the host's view is sent.
  const hostNote2 = "第二轮反馈：我说的是近卫必须避免被拖进天灾的节奏。";
  r = await call(roomHandler, jsonRequest("/api/room", { body: { action: "feedback", code: roomCode, version: state.version, text: hostNote2 }, token: hostToken }), env);
  assert.equal(r.status, 200, r.text);
  state = r.json.state;
  assert.equal(state.feedback.round, 2);
  assert.equal(state.feedback.status, "collecting");
  assert.equal(state.feedback.responses.radiant, "submitted");
  r = await call(roomHandler, jsonRequest("/api/room", { body: { action: "feedback", code: roomCode, version: state.version, text: "" }, token: guestToken }), env);
  assert.equal(r.status, 200, r.text);
  state = r.json.state;
  assert.equal(state.reviewStatus, "ready");
  assert.equal(state.feedbackRound, 2);
  assert.equal(state.feedback, null);
  assert.equal(state.review.round, 2);
  assert.equal(mock.reviews, 3);
  const secondFeedbackPayload = JSON.parse(mock.lastRequest.messages[1].content.slice(mock.lastRequest.messages[1].content.indexOf("{")));
  assert.equal(secondFeedbackPayload.playerFeedback.round, 2);
  assert.deepEqual(secondFeedbackPayload.playerFeedback.notes, [{ side: "近卫玩家", text: hostNote2 }]);
  assert.equal(Boolean(secondFeedbackPayload.previousReview.feedbackResponse), true);
  assert.equal(JSON.stringify(r.json).includes("避免被拖进天灾的节奏"), false);
  assert.equal(hiddenAfter.feedbackRound, 1);
  hiddenAfter = await internal(env, KEY.room(roomCode));
  assert.equal(hiddenAfter.feedback, null);
  assert.equal(hiddenAfter.feedbackRound, 2);
  const reviewGeneratedAt = state.review.generatedAt;
  r = await call(roomHandler, jsonRequest(`/api/room?code=${roomCode}`, { method: "GET", token: guestToken }), env);
  assert.equal(r.status, 200);
  assert.equal(r.json.state.reviewStatus, "ready");
  assert.equal(r.json.state.review.generatedAt, reviewGeneratedAt);
  assert.equal(r.json.state.you.side, "dire");
  r = await call(roomHandler, jsonRequest("/api/room", { body: { action: "review", code: roomCode }, token: guestToken }), env);
  assert.equal(r.status, 200);
  assert.equal(mock.reviews, 3);
  assert.equal(r.json.state.review.generatedAt, reviewGeneratedAt);
});

test("friend room: polling lazily resolves an expired round with a random timeout pick", async () => {
  const env = makeEnv();
  let r = await call(roomHandler, jsonRequest("/api/room", { body: { action: "create", side: "dire", timed: true } }), env);
  const { roomCode, playerToken: hostToken } = r.json;
  r = await call(roomHandler, jsonRequest("/api/room", { body: { action: "join", code: roomCode } }), env);
  const guestToken = r.json.playerToken;
  r = await call(roomHandler, jsonRequest("/api/room", { body: { action: "start", code: roomCode }, token: hostToken }), env);
  assert.equal(r.json.state.currentStep.side, "radiant"); // first ban is still radiant
  const hidden = await internal(env, KEY.room(roomCode));
  hidden.turnDeadline = Date.now() - 10;
  await overwrite(env, KEY.room(roomCode), hidden);
  r = await call(roomHandler, jsonRequest(`/api/room?code=${roomCode}`, { method: "GET", token: guestToken }), env);
  assert.equal(r.status, 200, r.text);
  assert.equal(r.json.state.turnIndex, 1);
  assert.equal(r.json.state.actions[0].actor, "timeout");
  assert.equal(r.json.state.actions[0].heroIds.length, 1);
  assert.ok(r.json.state.turnDeadline > Date.now());
  assert.equal(r.json.state.currentStep.side, "dire"); // host is dire, guest polling can now act
});

test("free device session + redeem UI API issue/reuse a one-time hashed card", async () => {
  const env = makeEnv({ BILLING_MODE: "paid", FREE_SIGNUP_CREDITS: "1" });
  let r = await call(redeemHandler, jsonRequest("/api/redeem", { body: { action: "session" } }), env);
  assert.equal(r.status, 200, r.text);
  const { deviceToken, quota } = r.json;
  assert.equal(quota.mode, "paid");
  assert.equal(quota.credits, 1);
  assert.ok(deviceToken);

  // Session with the issued token is stable.
  r = await call(redeemHandler, jsonRequest("/api/redeem", { body: { action: "session" }, deviceToken }), env);
  assert.equal(r.json.deviceToken, deviceToken);
  assert.equal(r.json.quota.credits, 1);

  const core = "ABCD2345EFGH";
  const hash = await hashRedeemCore(core);
  await overwrite(env, KEY.redeem(hash), {
    credits: 3,
    batch: "unit-test",
    createdAt: Date.now(),
    expiresAt: null,
    usedBy: null,
    usedAt: null,
  });
  r = await call(redeemHandler, jsonRequest("/api/redeem", { body: { action: "redeem", code: "DP-ABCD-2345-EFGH" }, deviceToken }), env);
  assert.equal(r.status, 200, r.text);
  assert.equal(r.json.added, 3);
  assert.equal(r.json.quota.credits, 4);
  assert.equal(r.json.code, "DP-ABCD-2345-EFGH");
  const card = JSON.parse(await env.BP_KV.get(KEY.redeem(hash)));
  assert.ok(card.usedBy);
  assert.equal("DP-ABCD-2345-EFGH" in card, false);
  assert.equal(JSON.stringify(card).includes("ABCD2345EFGH"), false);

  r = await call(redeemHandler, jsonRequest("/api/redeem", { body: { action: "redeem", code: "DP-ABCD-2345-EFGH" }, deviceToken }), env);
  assert.equal(r.status, 409);
  assert.equal(r.json.error.code, "CODE_USED");

  // Unknown and expired codes are rejected.
  r = await call(redeemHandler, jsonRequest("/api/redeem", { body: { action: "redeem", code: "DP-ZZZZ-ZZZZ-ZZZZ" }, deviceToken }), env);
  assert.equal(r.status, 404);
  const expiredCore = "WXYZ2345WXYZ";
  const expiredHash = await hashRedeemCore(expiredCore);
  await overwrite(env, KEY.redeem(expiredHash), { credits: 5, expiresAt: Date.now() - 1000, usedBy: null });
  r = await call(redeemHandler, jsonRequest("/api/redeem", { body: { action: "redeem", code: "DP-WXYZ-2345-WXYZ" }, deviceToken }), env);
  assert.equal(r.status, 410);
  assert.equal(r.json.error.code, "CODE_EXPIRED");

  // Paid mode: starting an AI game consumes one credit; zero credits yields 402 PAYMENT_REQUIRED.
  r = await call(bpHandler, jsonRequest("/api/bp", { body: { action: "start", playerSide: "radiant", timed: false }, deviceToken }), env);
  assert.equal(r.status, 200, r.text);
  r = await call(redeemHandler, jsonRequest("/api/redeem", { body: { action: "session" }, deviceToken }), env);
  assert.equal(r.json.quota.credits, 3);
  // Spend the remaining credits through three more AI game starts.
  for (let i = 0; i < 3; i += 1) {
    r = await call(bpHandler, jsonRequest("/api/bp", { body: { action: "start", playerSide: "dire", timed: false }, deviceToken }), env);
    assert.equal(r.status, 200, r.text);
  }
  r = await call(bpHandler, jsonRequest("/api/bp", { body: { action: "start", playerSide: "radiant", timed: false }, deviceToken }), env);
  assert.equal(r.status, 402);
  assert.equal(r.json.error.code, "PAYMENT_REQUIRED");
  r = await call(bpHandler, jsonRequest("/api/bp", { body: { action: "start", playerSide: "radiant", timed: false } }), env);
  assert.equal(r.status, 401);
  assert.equal(r.json.error.code, "DEVICE_SESSION_REQUIRED");
});

test("free mode (default): redeem endpoint exists but gameplay never blocks or charges", async () => {
  const env = makeEnv();
  let r = await call(redeemHandler, jsonRequest("/api/redeem", { body: { action: "session" } }), env);
  assert.equal(r.status, 200);
  assert.equal(r.json.quota.mode, "free");
  assert.equal(r.json.quota.credits, 0);
  assert.equal(r.json.billingMode, "free");
  const freeDeviceToken = r.json.deviceToken;
  for (let i = 0; i < 3; i += 1) {
    r = await call(bpHandler, jsonRequest("/api/bp", { body: { action: "start", playerSide: "radiant", timed: false }, deviceToken: freeDeviceToken }), env);
    assert.equal(r.status, 200, r.text);
  }
});

test("paid mode (reserved): friend BP is free; AI review prefers host credits and falls back to the requester", async () => {
  const env = makeEnv({ BILLING_MODE: "paid", FREE_SIGNUP_CREDITS: "0" });
  const mock = env.LLM_FETCH.stats;
  let r = await call(redeemHandler, jsonRequest("/api/redeem", { body: { action: "session" } }), env);
  const hostDevice = r.json.deviceToken;
  r = await call(redeemHandler, jsonRequest("/api/redeem", { body: { action: "session" } }), env);
  const guestDevice = r.json.deviceToken;
  assert.notEqual(hostDevice, guestDevice);
  assert.equal(r.json.quota.credits, 0);

  r = await call(roomHandler, jsonRequest("/api/room", { body: { action: "create", side: "radiant", timed: false }, deviceToken: hostDevice }), env);
  assert.equal(r.status, 200, r.text);
  const { roomCode, playerToken: hostToken } = r.json;
  r = await call(roomHandler, jsonRequest("/api/room", { body: { action: "join", code: roomCode }, deviceToken: guestDevice }), env);
  const guestToken = r.json.playerToken;
  r = await call(roomHandler, jsonRequest("/api/room", { body: { action: "start", code: roomCode }, token: hostToken, deviceToken: hostDevice }), env);
  let state = r.json.state;
  const tokens = { radiant: hostToken, dire: guestToken };
  const devices = { radiant: hostDevice, dire: guestDevice };
  let guard = 0;
  while (state.status === "drafting") {
    assert.ok(guard++ < 20);
    const step = state.currentStep;
    const hidden = await internal(env, KEY.room(roomCode));
    const heroIds = availableHeroIds(hidden).slice(0, step.count);
    r = await call(roomHandler, jsonRequest("/api/room", { body: { action: "move", code: roomCode, version: state.version, actionId: `paid-${guard}`, heroIds }, token: tokens[step.side], deviceToken: devices[step.side] }), env);
    assert.equal(r.status, 200, r.text);
    state = r.json.state;
  }
  assert.equal(state.status, "finished");
  // Nobody has credit yet -> the initial review costs a credit and fails with 402, no model call.
  r = await call(roomHandler, jsonRequest("/api/room", { body: { action: "review", code: roomCode }, token: guestToken, deviceToken: guestDevice }), env);
  assert.equal(r.status, 402);
  assert.equal(r.json.error.code, "PAYMENT_REQUIRED");
  assert.equal(mock.reviews, 0);

  // Guest redeems a 1-credit card; host still has zero. The requester pays as fallback.
  const core = "PAID2345WXYZ";
  const hash = await hashRedeemCore(core);
  await overwrite(env, KEY.redeem(hash), { credits: 1, batch: "paid-friend-review", createdAt: Date.now(), expiresAt: null, usedBy: null });
  r = await call(redeemHandler, jsonRequest("/api/redeem", { body: { action: "redeem", code: "DP-PAID-2345-WXYZ" }, deviceToken: guestDevice }), env);
  assert.equal(r.status, 200, r.text);
  assert.equal(r.json.quota.credits, 1);

  r = await call(roomHandler, jsonRequest("/api/room", { body: { action: "review", code: roomCode }, token: guestToken, deviceToken: guestDevice }), env);
  assert.equal(r.status, 200, r.text);
  state = r.json.state;
  assert.equal(r.json.state.reviewStatus, "ready");
  assert.equal(mock.reviews, 1);
  assert.equal(state.feedback, null);

  // Feedback re-reviews are included up to the per-game cap and do not charge credits.
  const hostFeedback = "付费测试：近卫对线强，但要小心天灾中期推进。";
  r = await call(roomHandler, jsonRequest("/api/room", { body: { action: "feedback", code: roomCode, version: state.version, text: hostFeedback }, token: hostToken, deviceToken: hostDevice }), env);
  assert.equal(r.status, 200, r.text);
  state = r.json.state;
  assert.equal(state.feedback.round, 1);
  assert.equal(state.feedback.status, "collecting");
  r = await call(roomHandler, jsonRequest("/api/room", { body: { action: "feedback", code: roomCode, version: state.version, text: "" }, token: guestToken, deviceToken: guestDevice }), env);
  assert.equal(r.status, 200, r.text);
  state = r.json.state;
  assert.equal(state.reviewStatus, "ready");
  assert.equal(state.feedbackRound, 1);
  assert.equal(state.feedback, null);
  assert.equal(mock.reviews, 2);
  const paidFeedbackPayload = JSON.parse(mock.lastRequest.messages[1].content.slice(mock.lastRequest.messages[1].content.indexOf("{")));
  assert.equal(paidFeedbackPayload.playerFeedback.round, 1);
  assert.deepEqual(paidFeedbackPayload.playerFeedback.notes, [{ side: "近卫玩家", text: hostFeedback }]);

  r = await call(redeemHandler, jsonRequest("/api/redeem", { body: { action: "session" }, deviceToken: guestDevice }), env);
  assert.equal(r.json.quota.credits, 0);
  r = await call(redeemHandler, jsonRequest("/api/redeem", { body: { action: "session" }, deviceToken: hostDevice }), env);
  assert.equal(r.json.quota.credits, 0);
});
