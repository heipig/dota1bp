// Pure Captain's Draft state machine, shared by the API functions and unit tests.
// 28-hero full-random pool · 4 alternating bans · 1-2-2-2-2-1 picks.
import { HERO_BY_ID, HEROES, DEFAULT_POOL_SIZE } from "../../public/heroes.js";
import { analysisStatusMap, emptyAnalysisBySide } from "./analysis-state.js";

export const SIDE_NAMES = Object.freeze({ radiant: "近卫", dire: "天灾" });
export const PHASE_NAMES = Object.freeze({ ban: "Ban", pick: "Pick" });
export const SIDES = Object.freeze(["radiant", "dire"]);
export const TOTAL_TURNS = 10;
export const DEFAULT_TURN_MS = 60_000;
export const POOL_SIZE = DEFAULT_POOL_SIZE;

export const BP_STEPS = Object.freeze([
  Object.freeze({ phase: "ban", side: "radiant", count: 1, label: "近卫 Ban 1", short: "近卫 Ban 1" }),
  Object.freeze({ phase: "ban", side: "dire", count: 1, label: "天灾 Ban 1", short: "天灾 Ban 1" }),
  Object.freeze({ phase: "ban", side: "radiant", count: 1, label: "近卫 Ban 2", short: "近卫 Ban 2" }),
  Object.freeze({ phase: "ban", side: "dire", count: 1, label: "天灾 Ban 2", short: "天灾 Ban 2" }),
  Object.freeze({ phase: "pick", side: "radiant", count: 1, label: "近卫 1P", short: "近卫 1P" }),
  Object.freeze({ phase: "pick", side: "dire", count: 2, label: "天灾 1/2P", short: "天灾 1/2P" }),
  Object.freeze({ phase: "pick", side: "radiant", count: 2, label: "近卫 2/3P", short: "近卫 2/3P" }),
  Object.freeze({ phase: "pick", side: "dire", count: 2, label: "天灾 3/4P", short: "天灾 3/4P" }),
  Object.freeze({ phase: "pick", side: "radiant", count: 2, label: "近卫 4/5P", short: "近卫 4/5P" }),
  Object.freeze({ phase: "pick", side: "dire", count: 1, label: "天灾 5P", short: "天灾 5P" }),
]);

export class GameError extends Error {
  constructor(code, message, status = 400) {
    super(message);
    this.name = "GameError";
    this.code = code;
    this.status = status;
  }
}

/** Cryptographically unbiased integer in [0, max). Injectable for tests. */
export function secureRandomInt(max) {
  if (!Number.isInteger(max) || max <= 0) throw new RangeError("max must be a positive integer");
  const limit = Math.floor(0x1_0000_0000 / max) * max;
  const buf = new Uint32Array(1);
  let value;
  do {
    crypto.getRandomValues(buf);
    value = buf[0];
  } while (value >= limit);
  return value % max;
}

export function shuffleCopy(items, rng = secureRandomInt) {
  const arr = [...items];
  for (let i = arr.length - 1; i > 0; i -= 1) {
    const j = rng(i + 1);
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

/** Every 28-hero subset of the 112-hero library is equally likely. No strata, no role guarantees. */
export function generatePool(rng = secureRandomInt) {
  return shuffleCopy(HEROES.map((hero) => hero.id), rng).slice(0, POOL_SIZE);
}

export function validatePool(pool) {
  if (!Array.isArray(pool)) throw new GameError("BAD_POOL", "英雄池数据无效", 500);
  if (pool.length !== POOL_SIZE) throw new GameError("BAD_POOL", `英雄池必须包含 ${POOL_SIZE} 名英雄`, 500);
  if (new Set(pool).size !== POOL_SIZE) throw new GameError("BAD_POOL", "英雄池存在重复英雄", 500);
  for (const id of pool) {
    if (typeof id !== "string" || !HERO_BY_ID[id]) throw new GameError("BAD_POOL", "英雄池包含未知英雄", 500);
  }
  return pool;
}

export function currentStep(state) {
  if (state.status !== "drafting") return null;
  const step = BP_STEPS[state.turnIndex];
  if (!step) return null;
  return { index: state.turnIndex, ...step };
}

export function lockedHeroIds(actions = []) {
  const ids = new Set();
  for (const action of actions) for (const id of action.heroIds) ids.add(id);
  return ids;
}

export function availableHeroIds(state) {
  const locked = lockedHeroIds(state.actions);
  return state.pool.filter((id) => !locked.has(id));
}

export function isTimedStep(state, step = BP_STEPS[state.turnIndex]) {
  if (!state.timed || !step) return false;
  // In AI games only the human's decision rounds are timed; model thinking never costs the player time.
  if (state.mode === "ai") return step.side === state.playerSide;
  return true;
}

export function isAiTurn(state) {
  const step = BP_STEPS[state.turnIndex];
  return state.mode === "ai" && state.status === "drafting" && Boolean(step) && step.side !== state.playerSide;
}

/**
 * Create the core draft fields. API handlers attach seats, tokens and owner ids.
 * AI games start drafting immediately; friend rooms wait for a guest and host start.
 */
export function createDraftState({
  mode,
  pool = generatePool(),
  playerSide = null,
  timed = false,
  now = Date.now(),
  turnMs = DEFAULT_TURN_MS,
  id = null,
  code = null,
} = {}) {
  if (mode !== "ai" && mode !== "friend") throw new GameError("BAD_MODE", "未知的对战模式", 400);
  if (mode === "ai" && !SIDES.includes(playerSide)) throw new GameError("BAD_SIDE", "请选择近卫或天灾", 400);
  validatePool(pool);

  const state = {
    id,
    code,
    mode,
    status: mode === "ai" ? "drafting" : "waiting",
    pool: [...pool],
    playerSide: mode === "ai" ? playerSide : null,
    timed: Boolean(timed),
    turnMs: Number.isFinite(turnMs) ? Math.max(1000, Math.floor(turnMs)) : DEFAULT_TURN_MS,
    turnIndex: 0,
    actions: [],
    version: 1,
    createdAt: now,
    updatedAt: now,
    startedAt: mode === "ai" ? now : null,
    finishedAt: null,
    turnDeadline: null,
    reviewStatus: "idle",
    review: null,
    reviewError: null,
    reviewStartedAt: null,
    // Optional private notes supplied by a player right before the AI review.
    // Internal only: toPublicState() strips this field.
    humanAnalysis: null,
    // Friend rooms: each captain independently submits notes or skips (internal text).
    analysisBySide: emptyAnalysisBySide(),
  };

  if (mode === "ai" && state.timed && isTimedStep(state)) state.turnDeadline = now + state.turnMs;
  return state;
}

/** A friend room becomes ready once both seats are filled; the host then calls this. */
export function startFriendDraft(state, { now = Date.now() } = {}) {
  if (state.mode !== "friend") throw new GameError("BAD_MODE", "该房间不是好友房", 400);
  if (state.status === "drafting" || state.status === "finished") return state;
  if (state.status !== "ready") throw new GameError("NOT_READY", "双方尚未全部就位", 409);
  if (!state.seats?.radiant?.tokenHash || !state.seats?.dire?.tokenHash) {
    throw new GameError("NOT_READY", "双方尚未全部就位", 409);
  }
  const next = {
    ...state,
    status: "drafting",
    startedAt: now,
    updatedAt: now,
    version: state.version + 1,
    turnDeadline: null,
  };
  if (isTimedStep(next, BP_STEPS[next.turnIndex])) next.turnDeadline = now + next.turnMs;
  return next;
}

function cleanComment(value) {
  return String(value ?? "")
    .replace(/\s+/g, " ")
    .replace(/[<>]/g, "")
    .trim()
    .slice(0, 64);
}

/**
 * Lock the heroes of the current decision round and advance the state machine.
 * Pure: returns a new state object. Callers must have checked the actor's authority.
 */
export function applyTurn(
  state,
  { side, heroIds, comments = [], actor = "player", source = null, actionId = null, at = Date.now() },
) {
  if (state.status !== "drafting") throw new GameError("NOT_DRAFTING", "当前不在 BP 阶段", 409);
  const step = BP_STEPS[state.turnIndex];
  if (!step) throw new GameError("DRAFT_FINISHED", "BP 已经结束", 409);
  if (side !== step.side) throw new GameError("NOT_YOUR_TURN", "现在不是你的回合", 409);

  if (!Array.isArray(heroIds) || heroIds.some((id) => typeof id !== "string")) {
    throw new GameError("BAD_SELECTION", "英雄选择格式无效", 400);
  }
  if (heroIds.length !== step.count) {
    throw new GameError("BAD_COUNT", `${step.label} 必须选择 ${step.count} 名英雄`, 400);
  }
  if (new Set(heroIds).size !== heroIds.length) throw new GameError("DUP_HERO", "同一回合不能重复选择同一英雄", 400);
  const available = new Set(availableHeroIds(state));
  for (const id of heroIds) {
    if (!state.pool.includes(id) || !available.has(id)) {
      throw new GameError("HERO_UNAVAILABLE", "所选英雄不在当前可选英雄池中", 409);
    }
    if (!HERO_BY_ID[id]) throw new GameError("UNKNOWN_HERO", "未知英雄", 400);
  }

  const cleaned = comments.map(cleanComment);
  if (actor === "ai" && (cleaned.length !== heroIds.length || cleaned.some((c) => !c))) {
    throw new GameError("BAD_COMMENTS", "AI 每次选择必须附带一句锐评", 502);
  }

  const action = {
    turn: state.turnIndex,
    phase: step.phase,
    side: step.side,
    heroIds: [...heroIds],
    comments: actor === "ai" ? cleaned : [],
    actor,
    source: source || (actor === "ai" ? "model" : actor),
    actionId: actionId || null,
    at,
  };

  const next = {
    ...state,
    actions: [...state.actions, action],
    turnIndex: state.turnIndex + 1,
    version: state.version + 1,
    updatedAt: at,
    turnDeadline: null,
  };

  if (next.turnIndex >= TOTAL_TURNS) {
    next.status = "finished";
    next.finishedAt = at;
    next.reviewStatus = "idle";
    next.review = null;
    next.reviewError = null;
    next.reviewStartedAt = null;
  } else {
    next.status = "drafting";
    remainingReviewReset(next);
    if (isTimedStep(next, BP_STEPS[next.turnIndex])) next.turnDeadline = at + next.turnMs;
  }
  return next;
}

function remainingReviewReset(next) {
  // A drafting state must never carry a previous review (guards odd imported states).
  if (next.turnIndex < TOTAL_TURNS) {
    next.reviewStatus = "idle";
    next.reviewError = null;
    next.reviewStartedAt = null;
  }
}

export function sampleUnique(items, count, rng = secureRandomInt) {
  if (count < 0 || count > items.length) throw new GameError("BAD_COUNT", "人数不足", 400);
  const copy = [...items];
  const picked = [];
  for (let i = 0; i < count; i += 1) {
    const index = rng(copy.length);
    picked.push(copy.splice(index, 1)[0]);
  }
  return picked;
}

/**
 * If the current timed decision round is overdue, lock random heroes and move to the next turn.
 * Lazy resolution: called at the start of every authenticated state read / write. Only one
 * overdue round is resolved per call and the following round gets a fresh full timer.
 */
export function resolveTimeout(state, { now = Date.now(), rng = secureRandomInt } = {}) {
  if (state.status !== "drafting" || !state.timed || !state.turnDeadline) return { state, timedOut: false };
  if (now < state.turnDeadline) return { state, timedOut: false };
  const step = BP_STEPS[state.turnIndex];
  const heroIds = sampleUnique(availableHeroIds(state), step.count, rng);
  const next = applyTurn(state, {
    side: step.side,
    heroIds,
    comments: [],
    actor: "timeout",
    source: "timeout",
    actionId: `timeout:${state.turnIndex}:${state.version}`,
    at: now,
  });
  return { state: next, timedOut: true };
}

/** Find the side that owns a raw player token, using hashes stored in state.seats. */
export async function sha256Hex(text) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export function hasActionId(state, actionId) {
  if (!actionId) return false;
  return state.actions.some((action) => action.actionId === actionId);
}

/** Serialise a draft for a player without leaking seat token hashes or owner device ids. */
export function toPublicState(state, { side = null, isHost = false } = {}) {
  const { seats, ownerUid, humanAnalysis, analysisBySide, ...rest } = state;
  return {
    ...rest,
    // Only waiting/submitted/skipped is public; neither player's raw notes leave the server.
    analysisStatus: analysisStatusMap(analysisBySide),
    steps: BP_STEPS,
    totalTurns: TOTAL_TURNS,
    currentStep: currentStep(state),
    players: {
      radiant: Boolean(seats?.radiant?.tokenHash),
      dire: Boolean(seats?.dire?.tokenHash),
    },
    you: side ? { side, isHost: Boolean(isHost) } : null,
  };
}
