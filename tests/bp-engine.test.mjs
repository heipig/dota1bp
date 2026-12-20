import test from "node:test";
import assert from "node:assert/strict";
import { HEROES, HERO_BY_ID, ATTR_COUNTS } from "../public/heroes.js";
import {
  BP_STEPS,
  DEFAULT_TURN_MS,
  POOL_SIZE,
  TOTAL_TURNS,
  GameError,
  applyTurn,
  availableHeroIds,
  createDraftState,
  currentStep,
  generatePool,
  isAiTurn,
  isTimedStep,
  lockedHeroIds,
  resolveTimeout,
  sampleUnique,
  startFriendDraft,
  toPublicState,
} from "../functions/_lib/bp-engine.js";

function seededRng(seed = 123456789) {
  let state = seed >>> 0;
  return (max) => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state % max;
  };
}

function playOne(state, at, rng = seededRng(99)) {
  const step = BP_STEPS[state.turnIndex];
  const heroIds = sampleUnique(availableHeroIds(state), step.count, rng);
  return applyTurn(state, {
    side: step.side,
    heroIds,
    comments: step.side === "dire" ? heroIds.map(() => "测试锐评") : [],
    actor: step.side === "dire" ? "ai" : "player",
    source: "test",
    actionId: `test:${state.turnIndex}:${state.version}`,
    at,
  });
}

test("hero library: 112 unique 6.83d heroes, 37/35/40, valid fields", () => {
  assert.equal(HEROES.length, 112);
  assert.deepEqual(ATTR_COUNTS, { str: 37, agi: 35, int: 40 });
  assert.equal(new Set(HEROES.map((hero) => hero.id)).size, 112);
  assert.equal(new Set(HEROES.map((hero) => hero.portraitId)).size, 112);
  for (const hero of HEROES) {
    assert.ok(hero.name && hero.en && hero.attr && hero.tags.length >= 3 && hero.positions.length >= 1, hero.id);
    assert.ok(hero.positions.every((p) => p >= 1 && p <= 5));
    assert.equal(hero.avatar, `/assets/heroes/${hero.id}.jpg`);
  }
});

test("BP steps exactly implement bans and 1-2-2-2-2-1 picks", () => {
  assert.equal(BP_STEPS.length, TOTAL_TURNS);
  const locks = BP_STEPS.flatMap((step) => Array.from({ length: step.count }, () => ({ phase: step.phase, side: step.side })));
  assert.equal(locks.length, 14);
  assert.deepEqual(locks.slice(0, 4).map((x) => x.phase), ["ban", "ban", "ban", "ban"]);
  assert.deepEqual(locks.slice(0, 4).map((x) => x.side), ["radiant", "dire", "radiant", "dire"]);
  assert.ok(locks.slice(4).every((x) => x.phase === "pick"));
  assert.deepEqual(locks.slice(4).map((x) => x.side), [
    "radiant",
    "dire", "dire",
    "radiant", "radiant",
    "dire", "dire",
    "radiant", "radiant",
    "dire",
  ]);
  assert.equal(locks.filter((x) => x.phase === "ban").length, 4);
  assert.equal(locks.filter((x) => x.phase === "pick" && x.side === "radiant").length, 5);
  assert.equal(locks.filter((x) => x.phase === "pick" && x.side === "dire").length, 5);
});

test("pool is 28 unique library heroes and changes across random draws", () => {
  const seen = new Set();
  for (let i = 0; i < 80; i += 1) {
    const pool = generatePool();
    assert.equal(pool.length, POOL_SIZE);
    assert.equal(new Set(pool).size, POOL_SIZE);
    assert.ok(pool.every((id) => Boolean(HERO_BY_ID[id])));
    seen.add(pool.join(","));
  }
  assert.ok(seen.size > 70, "draws should not be identical");
});

test("full manual game: 10 decision rounds, 14 locked, 14 left, each side 5 picks", () => {
  let state = createDraftState({ mode: "ai", playerSide: "radiant", timed: false, now: 1_000_000, pool: generatePool(seededRng(7)) });
  assert.equal(state.pool.length, 28);
  assert.equal(state.status, "drafting");
  assert.equal(currentStep(state).label, "近卫 Ban 1");
  let at = 1_000_000;
  while (state.status === "drafting") {
    const before = state.turnIndex;
    state = playOne(state, (at += 1_000));
    assert.equal(state.turnIndex, before + 1);
    assert.equal(state.version, before + 2);
    assert.equal(state.reviewStatus, "idle");
    if (state.status !== "finished") assert.equal(state.turnDeadline, null, "untimed game never gets a deadline");
  }
  assert.equal(state.status, "finished");
  assert.equal(state.turnIndex, 10);
  assert.equal(state.actions.length, 10);
  assert.equal(lockedHeroIds(state.actions).size, 14);
  assert.equal(availableHeroIds(state).length, 14);
  const picks = state.actions.filter((a) => a.phase === "pick");
  for (const side of ["radiant", "dire"]) {
    assert.equal(picks.filter((a) => a.side === side).reduce((n, a) => n + a.heroIds.length, 0), 5);
    assert.equal(state.actions.filter((a) => a.phase === "ban" && a.side === side).length, 2);
  }
  assert.equal(currentStep(state), null);
  assert.throws(
    () => applyTurn(state, { side: "radiant", heroIds: [state.pool[0]] }),
    (err) => err instanceof GameError && err.code === "NOT_DRAFTING",
  );
});

test("applyTurn rejects wrong side, count, duplicates and unavailable heroes", () => {
  const state = createDraftState({ mode: "ai", playerSide: "radiant", timed: false, now: 500, pool: generatePool(seededRng(5)) });
  const pool = state.pool;
  assert.throws(() => applyTurn(state, { side: "dire", heroIds: [pool[0]] }), { code: "NOT_YOUR_TURN" });
  assert.throws(() => applyTurn(state, { side: "radiant", heroIds: [] }), { code: "BAD_COUNT" });
  assert.throws(() => applyTurn(state, { side: "radiant", heroIds: [pool[0], pool[1]] }), { code: "BAD_COUNT" });
  assert.throws(() => applyTurn(state, { side: "radiant", heroIds: ["not-a-hero"] }), { code: "HERO_UNAVAILABLE" });
  // AI decisions must each come with a comment.
  assert.throws(
    () => applyTurn(state, { side: "radiant", heroIds: [pool[0]], actor: "ai", comments: [], at: 501 }),
    { code: "BAD_COMMENTS" },
  );

  // Advance four single-ban rounds; turn index 4 is Radiant 1P, index 5 is Dire's double pick.
  let next = state;
  for (let i = 0; i < 5; i += 1) {
    const step = BP_STEPS[next.turnIndex];
    next = applyTurn(next, {
      side: step.side,
      heroIds: availableHeroIds(next).slice(0, step.count),
      comments: step.side === "dire" ? Array.from({ length: step.count }, () => "测试锐评") : [],
      actor: step.side === "dire" ? "ai" : "player",
      at: 502 + i,
    });
  }
  assert.equal(BP_STEPS[next.turnIndex].label, "天灾 1/2P");
  assert.equal(BP_STEPS[next.turnIndex].count, 2);
  const usedBefore = lockedHeroIds(next.actions);
  const firstAvailable = availableHeroIds(next).slice(0, 3);
  assert.equal(usedBefore.has(firstAvailable[0]), false);
  assert.throws(
    () => applyTurn(next, { side: "dire", heroIds: [next.actions[0].heroIds[0], firstAvailable[0]], at: 600 }),
    { code: "HERO_UNAVAILABLE" },
  );
  assert.throws(
    () => applyTurn(next, { side: "dire", heroIds: [firstAvailable[0], firstAvailable[0]], at: 600 }),
    { code: "DUP_HERO" },
  );
  assert.throws(
    () => applyTurn(next, { side: "radiant", heroIds: firstAvailable.slice(0, 2), at: 600 }),
    { code: "NOT_YOUR_TURN" },
  );
});

test("AI timed games: only the human's rounds have deadlines; AI turn has none", () => {
  const now = 2_000_000;
  let state = createDraftState({ mode: "ai", playerSide: "radiant", timed: true, now, pool: generatePool(seededRng(11)) });
  assert.equal(state.turnDeadline, now + DEFAULT_TURN_MS);
  assert.equal(isTimedStep(state), true);
  assert.equal(isAiTurn(state), false);
  state = applyTurn(state, { side: "radiant", heroIds: [availableHeroIds(state)[0]], at: now + 1000 });
  assert.equal(state.turnIndex, 1);
  assert.equal(isTimedStep(state, BP_STEPS[1]), false);
  assert.equal(state.turnDeadline, null);
  assert.equal(isAiTurn(state), true);
  state = applyTurn(state, { side: "dire", heroIds: availableHeroIds(state).slice(0, 1), comments: ["抢节奏"], actor: "ai", at: now + 2000 });
  assert.equal(state.turnIndex, 2);
  assert.equal(state.turnDeadline, now + 2000 + DEFAULT_TURN_MS);
  assert.equal(BP_STEPS[state.turnIndex].label, "近卫 Ban 2");
  assert.equal(isAiTurn(state), false);
});

test("timeout resolution auto-locks correct count and resets a fresh timer; double-pick chooses two", () => {
  const now = 3_000_000;
  let state = createDraftState({ mode: "ai", playerSide: "radiant", timed: true, now, pool: generatePool(seededRng(21)) });
  let result = resolveTimeout(state, { now: now + DEFAULT_TURN_MS - 1 });
  assert.equal(result.timedOut, false);
  result = resolveTimeout(state, { now: now + DEFAULT_TURN_MS });
  assert.equal(result.timedOut, true);
  state = result.state;
  assert.equal(state.actions[0].actor, "timeout");
  assert.equal(state.actions[0].heroIds.length, 1);
  assert.equal(state.turnIndex, 1);
  assert.equal(state.turnDeadline, null, "next round is AI side, so it is untimed");

  // Build a friend-mode timed state: every round is timed, including double picks.
  const base = createDraftState({ mode: "friend", timed: true, now, turnMs: 5_000, pool: generatePool(seededRng(22)) });
  const friend = { ...base, status: "drafting", seats: { radiant: { tokenHash: "r" }, dire: { tokenHash: "d" } }, turnDeadline: now + 5000 };
  assert.equal(isTimedStep(friend), true);
  state = friend;
  let at = now;
  for (let i = 0; i < 5; i += 1) {
    const step = BP_STEPS[state.turnIndex];
    state = applyTurn(state, { side: step.side, heroIds: availableHeroIds(state).slice(0, step.count), at: at + 1000 });
    at += 1000;
  }
  assert.equal(state.turnIndex, 5);
  assert.equal(BP_STEPS[5].count, 2);
  assert.equal(state.turnDeadline, at + 5000);
  const timedOut = resolveTimeout(state, { now: at + 5000 });
  assert.equal(timedOut.timedOut, true);
  assert.equal(timedOut.state.actions.at(-1).heroIds.length, 2);
  assert.equal(new Set(timedOut.state.actions.at(-1).heroIds).size, 2);
  assert.equal(timedOut.state.actions.at(-1).actor, "timeout");
  assert.equal(timedOut.state.turnIndex, 6);
  assert.equal(timedOut.state.turnDeadline, at + 5000 + 5000);
});

test("friend draft start requires both seats and sets first timed deadline", () => {
  const now = 4_000_000;
  const base = createDraftState({ mode: "friend", timed: true, now, pool: generatePool(seededRng(31)) });
  assert.equal(base.status, "waiting");
  assert.throws(() => startFriendDraft(base, { now }), { code: "NOT_READY" });
  const ready = { ...base, status: "ready", seats: { radiant: { tokenHash: "r", joinedAt: now }, dire: { tokenHash: "d", joinedAt: now } } };
  const started = startFriendDraft(ready, { now: now + 500 });
  assert.equal(started.status, "drafting");
  assert.equal(started.turnDeadline, now + 500 + DEFAULT_TURN_MS);
  assert.equal(startFriendDraft(started, { now: now + 900 }).version, started.version, "already drafting is idempotent");
});

test("public state strips token hashes and owner device ids", () => {
  const state = createDraftState({ mode: "friend", timed: false, now: 100, pool: generatePool(seededRng(41)) });
  state.seats = { radiant: { tokenHash: "secret-hash-r", joinedAt: 1 }, dire: { tokenHash: null, joinedAt: null } };
  state.ownerUid = "owner-secret-uid";
  const visible = toPublicState(state, { side: "radiant", isHost: true });
  assert.equal(visible.you.side, "radiant");
  assert.equal(visible.you.isHost, true);
  assert.deepEqual(visible.players, { radiant: true, dire: false });
  assert.equal("seats" in visible, false);
  assert.equal("ownerUid" in visible, false);
  const serialized = JSON.stringify(visible);
  assert.equal(serialized.includes("secret-hash-r"), false);
  assert.equal(serialized.includes("owner-secret-uid"), false);
  assert.equal(visible.steps.length, 10);
});
