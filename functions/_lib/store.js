// KV access helpers. All room/game documents are JSON strings stored under short prefixes.
import { ApiError } from "./http.js";

export const KEY = {
  room: (code) => `room:${code}`,
  game: (id) => `aigame:${id}`,
  quota: (uid) => `quota:${uid}`,
  redeem: (hash) => `redeem:${hash}`,
  rate: (key) => `rate:${key}`,
};

export function getKv(env) {
  if (!env?.BP_KV || typeof env.BP_KV.get !== "function" || typeof env.BP_KV.put !== "function") {
    throw new ApiError(500, "CONFIG_ERROR", "服务端未绑定 BP_KV");
  }
  return env.BP_KV;
}

export function intEnv(env, name, fallback, { min = 0, max = Number.MAX_SAFE_INTEGER } = {}) {
  const raw = env?.[name];
  if (raw === undefined || raw === null || raw === "") return fallback;
  const value = Number.parseInt(String(raw), 10);
  if (!Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, value));
}

export function roomTtlSeconds(env) {
  return intEnv(env, "ROOM_TTL_SECONDS", 86_400, { min: 300, max: 30 * 86_400 });
}

export function gameTtlSeconds(env) {
  return intEnv(env, "GAME_TTL_SECONDS", 86_400, { min: 300, max: 30 * 86_400 });
}

export async function getJson(env, key) {
  let raw;
  try {
    raw = await getKv(env).get(key);
  } catch (error) {
    console.error("[kv] get failed", key, error?.message || error);
    throw new ApiError(500, "KV_ERROR", "房间数据读取失败，请稍后再试");
  }
  if (raw === null || raw === undefined) return null;
  try {
    return typeof raw === "string" ? JSON.parse(raw) : raw;
  } catch {
    console.error("[kv] corrupt document", key);
    return null;
  }
}

export async function putJson(env, key, value, { ttlSeconds = undefined } = {}) {
  const options = ttlSeconds ? { expirationTtl: Math.max(60, Math.floor(ttlSeconds)) } : undefined;
  try {
    await getKv(env).put(key, JSON.stringify(value), options);
  } catch (error) {
    console.error("[kv] put failed", key, error?.message || error);
    throw new ApiError(500, "KV_ERROR", "房间数据保存失败，请稍后再试");
  }
  return value;
}

export async function deleteKey(env, key) {
  try {
    await getKv(env).delete(key);
  } catch (error) {
    console.error("[kv] delete failed", key, error?.message || error);
  }
}

/** Best-effort fixed-window limiter. KV is not atomic, but this deters casual abuse. */
export async function bumpRateLimit(env, key, { limit, windowSeconds, now = Date.now() }) {
  const bucket = Math.floor(now / (windowSeconds * 1000));
  const storageKey = KEY.rate(`${key}:${bucket}`);
  const current = (await getJson(env, storageKey)) || { count: 0 };
  if (current.count >= limit) return { allowed: false, remaining: 0 };
  await putJson(env, storageKey, { count: current.count + 1 }, { ttlSeconds: Math.max(60, windowSeconds * 2) });
  return { allowed: true, remaining: Math.max(0, limit - current.count - 1) };
}
