// /api/bp — AI opponent games. The server owns pool, turn state, AI decisions and the review.
import { guarded, ok, readJson, requireMethod, ApiError, booleanField, stringField } from "../_lib/http.js";
import {
  SIDES,
  applyTurn,
  availableHeroIds,
  createDraftState,
  currentStep,
  generatePool,
  hasActionId,
  resolveTimeout,
  toPublicState,
} from "../_lib/bp-engine.js";
import { fallbackAction, generateAiAction } from "../_lib/ai-coach.js";
import { sideForPlayerToken, makeSeat, createSeats } from "../_lib/player-auth.js";
import { playerTokenFromRequest, randomToken, getDeviceUid } from "../_lib/security.js";
import { billingMode, chargeQuota, pricing } from "../_lib/billing.js";
import { KEY, gameTtlSeconds, getJson, putJson } from "../_lib/store.js";
import { runReview } from "../_lib/review-service.js";
import {
  MAX_FEEDBACK_ROUNDS,
  emptyFeedbackResponses,
  normalizeFeedbackResponses,
  parseFeedbackText,
} from "../_lib/review-feedback.js";

function publicFor(state, side) {
  return toPublicState(state, { side, isHost: true });
}

function staleError(state, side) {
  return new ApiError(409, "STALE_STATE", "对局状态已更新，正在为你同步", {
    state: publicFor(state, side),
    serverNow: Date.now(),
  });
}

async function loadGame(env, id) {
  const state = await getJson(env, KEY.game(id));
  if (!state || state.mode !== "ai") throw new ApiError(404, "GAME_NOT_FOUND", "对局不存在或已过期");
  return state;
}

async function saveGame(env, state, now = Date.now()) {
  const saved = { ...state, updatedAt: now };
  await putJson(env, KEY.game(state.id), saved, { ttlSeconds: gameTtlSeconds(env) });
  return saved;
}

function actionIdFrom(body) {
  const raw = body?.actionId;
  return typeof raw === "string" && raw.trim() ? raw.trim().slice(0, 96) : null;
}

async function startGame(env, request, body) {
  const playerSide = stringField(body, "playerSide", { max: 16 });
  if (!SIDES.includes(playerSide)) throw new ApiError(400, "BAD_SIDE", "请选择近卫或天灾");
  const timed = booleanField(body, "timed");

  let uid = await getDeviceUid(env, request);
  if (billingMode(env) === "paid") {
    if (!uid) throw new ApiError(401, "DEVICE_SESSION_REQUIRED", "设备会话已失效，请刷新页面后重试");
    await chargeQuota(env, uid, pricing(env).aiGame, "ai_game");
  }

  const now = Date.now();
  const id = randomToken(12);
  const playerToken = randomToken(32);
  let state = createDraftState({
    id,
    mode: "ai",
    playerSide,
    timed,
    now,
    pool: generatePool(),
  });
  state.seats = createSeats();
  state.seats[playerSide] = await makeSeat(playerToken, now);
  state.hostSide = playerSide;
  state.ownerUid = uid || null;
  state = await saveGame(env, state, now);

  return ok({
    gameId: id,
    playerToken,
    state: publicFor(state, playerSide),
    serverNow: Date.now(),
  });
}

async function finishTimeout(env, state, now) {
  const { state: resolved, timedOut } = resolveTimeout(state, { now });
  if (!timedOut) return state;
  return saveGame(env, resolved, now);
}

export const onRequest = guarded(async ({ request, env }) => {
  const url = new URL(request.url);

  // State refresh is also the clock tick for timed player rounds.
  if (request.method === "GET") {
    const id = url.searchParams.get("gameId") || "";
    if (!/^[A-Za-z0-9_-]{8,80}$/.test(id)) throw new ApiError(400, "BAD_GAME_ID", "对局 ID 无效");
    const token = playerTokenFromRequest(request);
    if (!token) throw new ApiError(401, "PLAYER_TOKEN_REQUIRED", "缺少对局凭证");
    let state = await loadGame(env, id);
    const side = await sideForPlayerToken(state, token);
    if (!side) throw new ApiError(403, "NOT_A_PLAYER", "你不是这局游戏的参与者");
    state = await finishTimeout(env, state, Date.now());
    return ok({ state: publicFor(state, side), serverNow: Date.now() });
  }

  requireMethod(request, "POST");
  const body = await readJson(request);
  const action = body.action;
  if (action === "start") return startGame(env, request, body);

  if (!["move", "ai", "review", "feedback", "state"].includes(action)) throw new ApiError(400, "UNKNOWN_ACTION", "未知操作");
  const id = stringField(body, "gameId", { max: 80 });
  const token = playerTokenFromRequest(request);
  if (!token) throw new ApiError(401, "PLAYER_TOKEN_REQUIRED", "缺少对局凭证");
  let state = await loadGame(env, id);
  const side = await sideForPlayerToken(state, token);
  if (!side) throw new ApiError(403, "NOT_A_PLAYER", "你不是这局游戏的参与者");

  const now = Date.now();
  state = await finishTimeout(env, state, now);

  if (action === "state") {
    return ok({ state: publicFor(state, side), serverNow: Date.now() });
  }

  if (action === "move") {
    const actionId = actionIdFrom(body);
    if (actionId && hasActionId(state, actionId)) {
      return ok({ state: publicFor(state, side), serverNow: Date.now() });
    }
    if (body.version !== state.version) throw staleError(state, side);
    if (state.status !== "drafting") throw new ApiError(409, "NOT_DRAFTING", "当前不在 BP 阶段");
    const next = applyTurn(state, {
      side,
      heroIds: body.heroIds,
      comments: [],
      actor: "player",
      source: "player",
      actionId,
      at: Date.now(),
    });
    const saved = await saveGame(env, next);
    return ok({ state: publicFor(saved, side), serverNow: Date.now() });
  }

  if (action === "ai") {
    // Idempotent: only actually call the model when it is the AI side's decision round.
    if (state.status !== "drafting") return ok({ state: publicFor(state, side), serverNow: Date.now() });
    const step = currentStep(state);
    if (!step || step.side === side) return ok({ state: publicFor(state, side), serverNow: Date.now() });
    if (state.mode !== "ai") throw new ApiError(400, "BAD_MODE", "该对局不支持 AI 操作");

    let decision;
    try {
      decision = await generateAiAction(env, state, step);
    } catch (error) {
      console.warn(`[bp] AI decision threw unexpectedly, falling back: ${String(error?.message || error).slice(0, 180)}`);
      decision = { ...fallbackAction(state, step), source: "fallback" };
    }
    if (!availableHeroIds(state).length) throw new ApiError(409, "NO_HEROES_LEFT", "英雄池已空");

    let next;
    try {
      next = applyTurn(state, {
        side: step.side,
        heroIds: decision.heroIds,
        comments: decision.comments,
        actor: "ai",
        source: decision.source === "model" ? "model" : "fallback",
        actionId: `ai:${step.index}:${state.version}`,
        at: Date.now(),
      });
    } catch (error) {
      console.warn(`[bp] AI decision failed validation, using fallback: ${String(error?.message || error).slice(0, 180)}`);
      const fallback = fallbackAction(state, step);
      next = applyTurn(state, {
        side: step.side,
        heroIds: fallback.heroIds,
        comments: fallback.comments,
        actor: "ai",
        source: "fallback",
        actionId: `ai:${step.index}:${state.version}`,
        at: Date.now(),
      });
    }
    const saved = await saveGame(env, next);
    return ok({ state: publicFor(saved, side), serverNow: Date.now() });
  }

  if (action === "review") {
    if (state.status !== "finished") throw new ApiError(409, "NOT_FINISHED", "BP 尚未结束，暂时不能复盘");
    const saved = await runReview({ env, state, now: Date.now(), save: (next) => saveGame(env, next) });
    return ok({ state: publicFor(saved, side), serverNow: Date.now() });
  }

  if (action === "feedback") {
    if (state.status !== "finished") throw new ApiError(409, "NOT_FINISHED", "BP 尚未结束，暂时不能反馈");
    if (state.reviewStatus === "pending") return ok({ state: publicFor(state, side), serverNow: Date.now() });
    if (state.reviewStatus !== "ready" || !state.review) {
      throw new ApiError(409, "REVIEW_NOT_READY", "请先等 AI 给出复盘结果，再提交不服反馈");
    }
    const replacingPendingRound = Boolean(state.feedback && state.feedback.round);
    if (!replacingPendingRound && (state.feedbackRound || 0) >= MAX_FEEDBACK_ROUNDS) {
      throw new ApiError(409, "FEEDBACK_LIMIT_REACHED", `本局最多反馈重评 ${MAX_FEEDBACK_ROUNDS} 次，已经用完啦`);
    }
    const parsed = parseFeedbackText(body.text);
    if (!parsed.ok) throw new ApiError(400, parsed.code, parsed.message);
    if (!parsed.value) throw new ApiError(400, "FEEDBACK_EMPTY", "写下你觉得哪里不服，再提交反馈");

    const responses = state.feedback
      ? normalizeFeedbackResponses(state.feedback.responses)
      : emptyFeedbackResponses();
    responses[state.playerSide] = { done: true, text: parsed.value };
    const feedback = {
      round: state.feedback?.round ?? (state.feedbackRound || 0) + 1,
      responses,
      startedAt: state.feedback?.startedAt ?? now,
    };
    const next = {
      ...state,
      feedback,
      version: state.version + 1,
      updatedAt: now,
    };
    const saved = await runReview({ env, state: next, now: Date.now(), save: (nextState) => saveGame(env, nextState) });
    return ok({ state: publicFor(saved, side), serverNow: Date.now() });
  }

  throw new ApiError(400, "UNKNOWN_ACTION", "未知操作");
});
