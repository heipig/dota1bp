// /api/room — lightweight friend rooms. KV stores the whole room JSON; clients poll every 2s.
// Host creates and picks a side, guest joins via 6-char code, host starts when both are seated.
import { guarded, ok, readJson, requireMethod, ApiError, booleanField, stringField } from "../_lib/http.js";
import {
  SIDES,
  applyTurn,
  createDraftState,
  generatePool,
  hasActionId,
  resolveTimeout,
  startFriendDraft,
  toPublicState,
} from "../_lib/bp-engine.js";
import {
  playerTokenFromRequest,
  randomToken,
  generateRoomCode,
  normalizeRoomCode,
  getDeviceUid,
  clientIp,
} from "../_lib/security.js";
import { createSeats, makeSeat, otherSide, sideForPlayerToken } from "../_lib/player-auth.js";
import { bumpRateLimit, intEnv } from "../_lib/store.js";
import { loadStoredRoom, saveStoredRoom, storedRoomExists } from "../_lib/room-store.js";
import { isReviewInFlight, runReview } from "../_lib/review-service.js";
import { addQuotaCredits, billingMode, chargeQuota, ensureQuota, pricing } from "../_lib/billing.js";
import {
  MAX_FEEDBACK_ROUNDS,
  emptyFeedbackResponses,
  feedbackResponseStatus,
  isFeedbackComplete,
  normalizeFeedbackResponses,
  parseFeedbackText,
} from "../_lib/review-feedback.js";

function publicFor(state, side) {
  return toPublicState(state, { side, isHost: state.hostSide === side });
}

function staleError(state, side) {
  return new ApiError(409, "STALE_STATE", "房间状态已更新，正在为你同步", {
    state: publicFor(state, side),
    serverNow: Date.now(),
  });
}

async function loadRoom(env, codeInput) {
  const code = normalizeRoomCode(codeInput);
  if (!code) throw new ApiError(404, "ROOM_NOT_FOUND", "房间号不存在，请检查后重试");
  const state = await loadStoredRoom(env, code);
  if (!state || state.mode !== "friend") throw new ApiError(404, "ROOM_NOT_FOUND", "房间不存在或已过期");
  return state;
}

async function saveRoom(env, state, now = Date.now()) {
  return saveStoredRoom(env, state, now);
}

async function startRoomReview({ env, request, state, now = Date.now() }) {
  const feedback = state.feedback && isFeedbackComplete(state, state.feedback) ? state.feedback : null;
  // A ready review is cached for normal requests; a completed feedback round is the exception
  // (the old review stays public while the other captain's feedback is still being collected).
  if (state.reviewStatus === "ready" && state.review && !feedback) return state;
  if (isReviewInFlight(state, now, env)) return state;

  let charged = 0;
  let payer = null;
  // The first review follows the normal room-review billing policy. Feedback re-reviews do not
  // charge extra credits; each game is limited to MAX_FEEDBACK_ROUNDS feedback rounds instead.
  if (!feedback && billingMode(env) === "paid") {
    const price = pricing(env).roomReview;
    if (price > 0) {
      const requesterUid = await getDeviceUid(env, request);
      let candidate = state.ownerUid || requesterUid;
      if (!candidate) throw new ApiError(401, "DEVICE_SESSION_REQUIRED", "设备会话已失效，请刷新页面后重试");
      // Policy: the room owner pays for the friend-room review. If the owner has no credit,
      // the player who actively requests the review may pay with their own credit instead.
      if (state.ownerUid && requesterUid && requesterUid !== state.ownerUid) {
        const ownerQuota = await ensureQuota(env, state.ownerUid);
        if ((ownerQuota.credits || 0) < price) {
          const requesterQuota = await ensureQuota(env, requesterUid);
          if ((requesterQuota.credits || 0) >= price) candidate = requesterUid;
        }
      }
      await chargeQuota(env, candidate, price, "room_review");
      charged = price;
      payer = candidate;
    }
  }

  const saved = await runReview({
    env,
    state,
    now,
    save: (next) => saveRoom(env, next),
  });
  // In paid mode, a model failure should not silently keep the owner's credit.
  if (charged > 0 && payer && saved.reviewStatus === "error") {
    try {
      await addQuotaCredits(env, payer, charged, { source: "review_refund" });
    } catch (error) {
      console.warn(`[room] review refund failed: ${String(error?.message || error).slice(0, 160)}`);
    }
  }
  return saved;
}

async function allocateRoomCode(env) {
  for (let attempt = 0; attempt < 10; attempt += 1) {
    const code = generateRoomCode();
    if (!(await storedRoomExists(env, code))) return code;
  }
  throw new ApiError(503, "ROOM_CODE_EXHAUSTED", "房间号分配失败，请稍后重试");
}

function actionIdFrom(body) {
  const raw = body?.actionId;
  return typeof raw === "string" && raw.trim() ? raw.trim().slice(0, 96) : null;
}

async function createRoom(env, request, body) {
  const hostSide = stringField(body, "side", { max: 16 });
  if (!SIDES.includes(hostSide)) throw new ApiError(400, "BAD_SIDE", "请选择近卫或天灾");
  const timed = booleanField(body, "timed");

  const rate = await bumpRateLimit(env, `room-create:${clientIp(request)}`, {
    limit: intEnv(env, "ROOM_CREATE_RATE_LIMIT", 30, { min: 1, max: 500 }),
    windowSeconds: 60,
  });
  if (!rate.allowed) throw new ApiError(429, "RATE_LIMITED", "创建房间太频繁，请稍后再试");

  const uid = await getDeviceUid(env, request);
  if (billingMode(env) === "paid" && !uid) {
    throw new ApiError(401, "DEVICE_SESSION_REQUIRED", "设备会话已失效，请刷新页面后重试");
  }

  const now = Date.now();
  const code = await allocateRoomCode(env);
  const playerToken = randomToken(32);
  let state = createDraftState({ id: code, code, mode: "friend", timed, now, pool: generatePool() });
  state.seats = createSeats();
  state.seats[hostSide] = await makeSeat(playerToken, now);
  state.hostSide = hostSide;
  state.ownerUid = uid || null;
  state.status = "waiting";
  state = await saveRoom(env, state, now);
  return ok({ roomCode: code, playerToken, side: hostSide, state: publicFor(state, hostSide), serverNow: Date.now() });
}

async function joinRoom(env, request, body) {
  const code = normalizeRoomCode(stringField(body, "code", { max: 16 }));
  if (!code) throw new ApiError(404, "ROOM_NOT_FOUND", "房间号不存在，请检查后重试");
  let state = await loadRoom(env, code);
  const now = Date.now();
  const supplied = playerTokenFromRequest(request);

  // Re-opening an existing seat is always idempotent (host or guest).
  if (supplied) {
    const existing = await sideForPlayerToken(state, supplied);
    if (existing) {
      return ok({ roomCode: code, playerToken: supplied, side: existing, state: publicFor(state, existing), serverNow: now });
    }
  }

  if (state.status !== "waiting") throw new ApiError(409, "ROOM_FULL", "房间已满或对局已经开始");
  const guestSide = otherSide(state.hostSide);
  if (state.seats?.[guestSide]?.tokenHash) throw new ApiError(409, "ROOM_FULL", "房间已满");

  const playerToken = randomToken(32);
  const seat = await makeSeat(playerToken, now);
  state = {
    ...state,
    seats: { ...state.seats, [guestSide]: seat },
    status: "ready",
    updatedAt: now,
    version: state.version + 1,
  };
  state = await saveRoom(env, state, now);
  return ok({ roomCode: code, playerToken, side: guestSide, state: publicFor(state, guestSide), serverNow: Date.now() });
}

export const onRequest = guarded(async ({ request, env }) => {
  const url = new URL(request.url);

  // Polling endpoint. Also lazily resolves an overdue timed turn.
  if (request.method === "GET") {
    const code = url.searchParams.get("code") || "";
    const token = playerTokenFromRequest(request);
    if (!token) throw new ApiError(401, "PLAYER_TOKEN_REQUIRED", "缺少房间凭证");
    let state = await loadRoom(env, code);
    const side = await sideForPlayerToken(state, token);
    if (!side) throw new ApiError(403, "NOT_IN_ROOM", "你不在这个房间里");
    const now = Date.now();
    const { state: resolved, timedOut } = resolveTimeout(state, { now });
    if (timedOut) state = await saveRoom(env, resolved, now);
    return ok({ state: publicFor(state, side), serverNow: Date.now() });
  }

  requireMethod(request, "POST");
  const body = await readJson(request);
  const action = body.action;
  if (action === "create") return createRoom(env, request, body);
  if (action === "join") return joinRoom(env, request, body);
  if (!["start", "move", "feedback", "review", "state"].includes(action)) throw new ApiError(400, "UNKNOWN_ACTION", "未知操作");

  const code = normalizeRoomCode(stringField(body, "code", { max: 16 }));
  if (!code) throw new ApiError(404, "ROOM_NOT_FOUND", "房间号不存在，请检查后重试");
  const token = playerTokenFromRequest(request);
  if (!token) throw new ApiError(401, "PLAYER_TOKEN_REQUIRED", "缺少房间凭证");
  let state = await loadRoom(env, code);
  const side = await sideForPlayerToken(state, token);
  if (!side) throw new ApiError(403, "NOT_IN_ROOM", "你不在这个房间里");

  const now = Date.now();
  const { state: resolved, timedOut } = resolveTimeout(state, { now });
  if (timedOut) state = await saveRoom(env, resolved, now);

  if (action === "state") {
    return ok({ state: publicFor(state, side), serverNow: Date.now() });
  }

  if (action === "start") {
    if (state.status === "drafting" || state.status === "finished") {
      return ok({ state: publicFor(state, side), serverNow: Date.now() });
    }
    if (side !== state.hostSide) throw new ApiError(403, "HOST_ONLY", "只有房主可以开始对局");
    if (state.status === "waiting") throw new ApiError(409, "WAITING_FOR_OPPONENT", "还在等另一位队长加入");
    if (state.status !== "ready") throw new ApiError(409, "NOT_READY", "房间当前不能开始");
    const next = startFriendDraft(state, { now });
    const saved = await saveRoom(env, next, now);
    return ok({ state: publicFor(saved, side), serverNow: Date.now() });
  }

  if (action === "move") {
    const actionId = actionIdFrom(body);
    if (actionId && hasActionId(state, actionId)) {
      return ok({ state: publicFor(state, side), serverNow: Date.now() });
    }
    if (body.version !== state.version) throw staleError(state, side);
    if (state.status === "waiting" || state.status === "ready") throw new ApiError(409, "NOT_STARTED", "对局还没有开始");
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
    const saved = await saveRoom(env, next);
    return ok({ state: publicFor(saved, side), serverNow: Date.now() });
  }

  if (action === "review") {
    if (state.status !== "finished") throw new ApiError(409, "NOT_FINISHED", "BP 尚未结束，暂时不能复盘");
    const feedbackComplete = Boolean(state.feedback && isFeedbackComplete(state, state.feedback));
    if (state.reviewStatus === "ready" && state.review && !feedbackComplete) {
      return ok({ state: publicFor(state, side), serverNow: Date.now() });
    }
    if (isReviewInFlight(state, Date.now(), env)) {
      return ok({ state: publicFor(state, side), serverNow: Date.now() });
    }
    const saved = await startRoomReview({ env, request, state, now: Date.now() });
    return ok({ state: publicFor(saved, side), serverNow: Date.now() });
  }

  if (action === "feedback") {
    if (state.status !== "finished") throw new ApiError(409, "NOT_FINISHED", "BP 尚未结束，暂时不能反馈");
    if (state.reviewStatus === "pending") return ok({ state: publicFor(state, side), serverNow: Date.now() });
    if (!state.review || state.reviewStatus !== "ready") {
      throw new ApiError(409, "REVIEW_NOT_READY", "请先等 AI 给出复盘结果，再提交不服反馈");
    }
    if (body.version !== state.version) throw staleError(state, side);
    const parsed = parseFeedbackText(body.text);
    if (!parsed.ok) throw new ApiError(400, parsed.code, parsed.message);

    let feedback = state.feedback
      ? { ...state.feedback, responses: normalizeFeedbackResponses(state.feedback.responses) }
      : null;
    if (!feedback) {
      if ((state.feedbackRound || 0) >= MAX_FEEDBACK_ROUNDS) {
        throw new ApiError(409, "FEEDBACK_LIMIT_REACHED", `本局最多反馈重评 ${MAX_FEEDBACK_ROUNDS} 次，已经用完啦`);
      }
      if (!parsed.value) throw new ApiError(400, "FEEDBACK_EMPTY", "写下你觉得哪里不服，再提交反馈");
      feedback = {
        round: (state.feedbackRound || 0) + 1,
        responses: emptyFeedbackResponses(),
        startedAt: now,
      };
    } else if (feedbackResponseStatus(feedback.responses, side) !== "waiting") {
      // Idempotent: this captain already answered this feedback round.
      return ok({ state: publicFor(state, side), serverNow: Date.now() });
    }

    // The first responder must give a reason. Once a round is open, the other captain may
    // write their own view or explicitly skip (empty text); both sides' answers are then merged.
    feedback.responses[side] = { done: true, text: parsed.value };
    const next = {
      ...state,
      feedback,
      version: state.version + 1,
      updatedAt: now,
    };
    await saveRoom(env, next, now);
    if (!isFeedbackComplete(state, feedback)) {
      return ok({ state: publicFor(next, side), serverNow: Date.now() });
    }
    const saved = await startRoomReview({ env, request, state: next, now: Date.now() });
    return ok({ state: publicFor(saved, side), serverNow: Date.now() });
  }

  throw new ApiError(400, "UNKNOWN_ACTION", "未知操作");
});
