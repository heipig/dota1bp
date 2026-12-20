// Friend-room storage with an optional Cloudflare D1 "hot" backend.
//
// Why: Workers KV reads are cached at the edge for 60s by default, so a move made by one
// phone can take many seconds to appear on the other phone's polling request. D1 goes to a
// single strongly-consistent database instead, removing that stale-cache delay.
//
// If the optional BP_DB D1 binding is missing, this module transparently uses the original
// KV storage so the app keeps working. When BP_DB exists, D1 is authoritative for rooms;
// old rooms still in KV are migrated lazily on first read. The schema is created on demand.
import { ApiError } from "./http.js";
import { KEY, getJson, putJson, roomTtlSeconds } from "./store.js";

const ROOM_TABLE = "room_state";
const schemaReady = new WeakSet();

export function getRoomDb(env) {
  const db = env?.BP_DB;
  return db && typeof db.prepare === "function" ? db : null;
}

export function hasRoomDb(env) {
  return Boolean(getRoomDb(env));
}

function storeUnavailable(error) {
  console.warn(`[room-store] D1 error: ${String(error?.message || error).slice(0, 200)}`);
  return new ApiError(503, "ROOM_STORE_UNAVAILABLE", "房间存储暂时不可用，请稍后再试");
}

async function ensureSchema(db) {
  if (schemaReady.has(db)) return;
  await db
    .prepare(
      `CREATE TABLE IF NOT EXISTS ${ROOM_TABLE} (
        code TEXT PRIMARY KEY,
        state TEXT NOT NULL,
        updated_at INTEGER NOT NULL
      )`,
    )
    .run();
  schemaReady.add(db);
}

async function d1Put(db, state, updatedAt) {
  await db
    .prepare(
      `INSERT INTO ${ROOM_TABLE} (code, state, updated_at) VALUES (?, ?, ?)
       ON CONFLICT(code) DO UPDATE SET state = excluded.state, updated_at = excluded.updated_at`,
    )
    .bind(state.code, JSON.stringify(state), updatedAt)
    .run();
}

/** Returns the parsed room state, or null if it does not exist / has expired. */
export async function loadStoredRoom(env, code) {
  const db = getRoomDb(env);
  const ttlMs = roomTtlSeconds(env) * 1000;
  if (db) {
    try {
      await ensureSchema(db);
      const row = await db.prepare(`SELECT state, updated_at FROM ${ROOM_TABLE} WHERE code = ?`).bind(code).first();
      if (row?.state) {
        if (Number(row.updated_at) && Date.now() - Number(row.updated_at) > ttlMs) {
          await db.prepare(`DELETE FROM ${ROOM_TABLE} WHERE code = ?`).bind(code).run();
          return null;
        }
        return JSON.parse(row.state);
      }
    } catch (error) {
      throw storeUnavailable(error);
    }
  }

  // No D1 binding (or this legacy room predates D1): read KV. When D1 is available,
  // migrate the legacy document immediately so future polls read the strongly-consistent copy.
  const legacy = await getJson(env, KEY.room(code));
  if (!legacy) return null;
  if (db) {
    try {
      await ensureSchema(db);
      const updatedAt = Number(legacy.updatedAt) || Date.now();
      await d1Put(db, legacy, updatedAt);
    } catch (error) {
      throw storeUnavailable(error);
    }
  }
  return legacy;
}

export async function saveStoredRoom(env, state, now = Date.now()) {
  const saved = { ...state, updatedAt: now };
  const db = getRoomDb(env);
  if (db) {
    try {
      await ensureSchema(db);
      await d1Put(db, saved, now);
    } catch (error) {
      throw storeUnavailable(error);
    }
    return saved;
  }
  await putJson(env, KEY.room(state.code), saved, { ttlSeconds: roomTtlSeconds(env) });
  return saved;
}

/** Used while allocating a fresh room code; checks the same backend that loadStoredRoom uses. */
export async function storedRoomExists(env, code) {
  const db = getRoomDb(env);
  if (db) {
    try {
      await ensureSchema(db);
      const row = await db.prepare(`SELECT updated_at FROM ${ROOM_TABLE} WHERE code = ?`).bind(code).first();
      if (row && Number(row.updated_at) && Date.now() - Number(row.updated_at) <= roomTtlSeconds(env) * 1000) return true;
    } catch (error) {
      throw storeUnavailable(error);
    }
  }
  return Boolean(await getJson(env, KEY.room(code)));
}
