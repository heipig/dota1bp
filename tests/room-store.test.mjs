import test from "node:test";
import assert from "node:assert/strict";
import { loadStoredRoom, saveStoredRoom, storedRoomExists } from "../functions/_lib/room-store.js";
import { KEY, getJson, putJson } from "../functions/_lib/store.js";
import { onRequest as roomHandler } from "../functions/api/room.js";
import { call, jsonRequest, makeEnv } from "./helpers.mjs";

/** Minimal in-memory D1 stand-in for the four SQL statements used by room-store.js. */
class FakeD1 {
  constructor() {
    this.rows = new Map();
    this.queries = 0;
  }
  prepare(sql) {
    const db = this;
    const stmt = {
      args: [],
      bind(...args) {
        stmt.args = args;
        return stmt;
      },
      async run() {
        db.queries += 1;
        if (/^\s*CREATE TABLE IF NOT EXISTS room_state/i.test(sql)) return { success: true, meta: { changes: 0 } };
        if (/^\s*INSERT INTO room_state/i.test(sql)) {
          const [code, state, updatedAt] = stmt.args;
          db.rows.set(code, { state, updated_at: updatedAt });
          return { success: true, meta: { changes: 1 } };
        }
        if (/^\s*DELETE FROM room_state WHERE code = \?/i.test(sql)) {
          db.rows.delete(stmt.args[0]);
          return { success: true, meta: { changes: 1 } };
        }
        throw new Error(`Unexpected D1 run SQL: ${sql}`);
      },
      async first() {
        db.queries += 1;
        if (/^\s*SELECT state, updated_at FROM room_state WHERE code = \?/i.test(sql)) {
          const row = db.rows.get(stmt.args[0]);
          return row ? { ...row } : null;
        }
        if (/^\s*SELECT updated_at FROM room_state WHERE code = \?/i.test(sql)) {
          const row = db.rows.get(stmt.args[0]);
          return row ? { updated_at: row.updated_at } : null;
        }
        throw new Error(`Unexpected D1 first SQL: ${sql}`);
      },
    };
    return stmt;
  }
}

test("room-store: D1 is authoritative when bound; legacy KV rooms migrate lazily", async () => {
  const env = makeEnv({ BP_DB: new FakeD1() });
  const now = Date.now();
  const room = { id: "ABCDEF", code: "ABCDEF", mode: "friend", status: "ready", version: 3, updatedAt: now };
  const saved = await saveStoredRoom(env, room, now);
  assert.equal(saved.updatedAt, now);
  assert.equal(env.BP_DB.rows.has("ABCDEF"), true);
  assert.equal(await getJson(env, KEY.room("ABCDEF")), null); // D1 mode no longer writes the slow KV copy
  assert.equal((await loadStoredRoom(env, "ABCDEF")).version, 3);
  assert.equal(await storedRoomExists(env, "ABCDEF"), true);
  assert.equal(await storedRoomExists(env, "ZZZZZZ"), false);

  // A room created before D1 was enabled lives only in KV; the first read copies it into D1.
  const legacyEnv = makeEnv({ BP_DB: new FakeD1() });
  await putJson(legacyEnv, KEY.room("LEGACY"), { ...room, code: "LEGACY", updatedAt: now }, { ttlSeconds: 3600 });
  assert.equal("LEGACY" in Object.fromEntries(legacyEnv.BP_DB.rows), false);
  const migrated = await loadStoredRoom(legacyEnv, "LEGACY");
  assert.equal(migrated.code, "LEGACY");
  assert.equal(legacyEnv.BP_DB.rows.has("LEGACY"), true);
  await saveStoredRoom(legacyEnv, { ...migrated, version: 4 }, now + 1);
  assert.equal((await loadStoredRoom(legacyEnv, "LEGACY")).version, 4);

  // An expired D1 row is treated as missing and deleted.
  const expiredEnv = makeEnv({ BP_DB: new FakeD1(), ROOM_TTL_SECONDS: "300" });
  await saveStoredRoom(expiredEnv, room, Date.now() - 301_000);
  // Force the expiry check to look at the old timestamp by writing through the raw fake row.
  expiredEnv.BP_DB.rows.get("ABCDEF").updated_at = Date.now() - 301_000;
  assert.equal(await loadStoredRoom(expiredEnv, "ABCDEF"), null);
  assert.equal(expiredEnv.BP_DB.rows.has("ABCDEF"), false);
});

test("room API uses D1 when BP_DB is bound (create/join/start/move + poll)", async () => {
  const env = makeEnv({ BP_DB: new FakeD1() });
  let r = await call(roomHandler, jsonRequest("/api/room", { body: { action: "create", side: "radiant", timed: false } }), env);
  assert.equal(r.status, 200, r.text);
  const { roomCode, playerToken: hostToken } = r.json;
  assert.equal(env.BP_DB.rows.has(roomCode), true);
  assert.equal(await getJson(env, KEY.room(roomCode)), null);
  r = await call(roomHandler, jsonRequest("/api/room", { body: { action: "join", code: roomCode } }), env);
  assert.equal(r.status, 200, r.text);
  const guestToken = r.json.playerToken;
  r = await call(roomHandler, jsonRequest("/api/room", { body: { action: "start", code: roomCode }, token: hostToken }), env);
  assert.equal(r.status, 200, r.text);
  let state = r.json.state;
  const heroIds = state.pool.slice(0, state.currentStep.count);
  r = await call(roomHandler, jsonRequest("/api/room", { body: { action: "move", code: roomCode, version: state.version, actionId: "d1-move-1", heroIds }, token: hostToken }), env);
  assert.equal(r.status, 200, r.text);
  assert.equal(r.json.state.turnIndex, 1);
  r = await call(roomHandler, jsonRequest(`/api/room?code=${roomCode}`, { method: "GET", token: guestToken }), env);
  assert.equal(r.status, 200, r.text);
  assert.equal(r.json.state.turnIndex, 1);
  assert.equal(r.json.state.actions[0].heroIds.length, heroIds.length);
  assert.equal(env.BP_DB.queries > 5, true);
});
