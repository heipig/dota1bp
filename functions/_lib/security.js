// Tokens, room codes, and anonymous device sessions. Web Crypto only (Workers + Node 24).
import { ApiError } from "./http.js";

const encoder = new TextEncoder();
const decoder = new TextDecoder();

export function bytesToBase64url(bytes) {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

export function base64urlToBytes(value) {
  const normalized = String(value).replace(/-/g, "+").replace(/_/g, "/");
  const padded = normalized + "=".repeat((4 - (normalized.length % 4)) % 4);
  const binary = atob(padded);
  return Uint8Array.from(binary, (char) => char.charCodeAt(0));
}

export function randomToken(byteLength = 32) {
  const bytes = new Uint8Array(byteLength);
  crypto.getRandomValues(bytes);
  return bytesToBase64url(bytes);
}

export async function sha256Hex(text) {
  const digest = await crypto.subtle.digest("SHA-256", encoder.encode(String(text)));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

export function timingSafeEqual(a, b) {
  const left = String(a);
  const right = String(b);
  let diff = left.length ^ right.length;
  const length = Math.max(left.length, right.length);
  for (let i = 0; i < length; i += 1) {
    diff |= (left.charCodeAt(i) || 0) ^ (right.charCodeAt(i) || 0);
  }
  return diff === 0;
}

export async function hashPlayerToken(token) {
  return sha256Hex(`dota-bp:player:v1:${token}`);
}

// Unambiguous alphabet: no 0/O, 1/I/L.
export const ROOM_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";

export function generateRoomCode(length = 6) {
  let code = "";
  const limit = Math.floor(256 / ROOM_ALPHABET.length) * ROOM_ALPHABET.length;
  const buf = new Uint8Array(1);
  while (code.length < length) {
    crypto.getRandomValues(buf);
    if (buf[0] < limit) code += ROOM_ALPHABET[buf[0] % ROOM_ALPHABET.length];
  }
  return code;
}

export function normalizeRoomCode(input) {
  const code = String(input || "").trim().toUpperCase();
  return /^[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{6}$/.test(code) ? code : null;
}

export function playerTokenFromRequest(request) {
  const direct = request.headers.get("x-player-token");
  if (direct) return direct.trim();
  const auth = request.headers.get("authorization") || "";
  const match = /^Bearer\s+(.+)$/i.exec(auth.trim());
  return match ? match[1].trim() : null;
}

export function deviceTokenFromRequest(request) {
  return (request.headers.get("x-device-token") || "").trim() || null;
}

function sessionSecret(env) {
  if (!env.SESSION_SECRET || String(env.SESSION_SECRET).length < 8) {
    throw new ApiError(500, "CONFIG_ERROR", "服务端缺少 SESSION_SECRET 配置");
  }
  return String(env.SESSION_SECRET);
}

async function hmac(env, payload) {
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(sessionSecret(env)),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"],
  );
  return new Uint8Array(await crypto.subtle.sign("HMAC", key, encoder.encode(payload)));
}

export async function signDeviceToken(env, uid, now = Date.now()) {
  const payload = bytesToBase64url(encoder.encode(JSON.stringify({ v: 1, uid, iat: now })));
  const signature = bytesToBase64url(await hmac(env, payload));
  return `${payload}.${signature}`;
}

export async function verifyDeviceToken(env, token) {
  try {
    if (!token || !token.includes(".")) return null;
    const [payload, signature] = token.split(".");
    if (!payload || !signature) return null;
    const expected = bytesToBase64url(await hmac(env, payload));
    if (!timingSafeEqual(expected, signature)) return null;
    const data = JSON.parse(decoder.decode(base64urlToBytes(payload)));
    if (data?.v !== 1 || typeof data.uid !== "string" || !/^[a-f0-9]{24}$/.test(data.uid)) return null;
    if (!Number.isFinite(data.iat)) return null;
    return data;
  } catch {
    return null;
  }
}

export async function getDeviceUid(env, request) {
  const token = deviceTokenFromRequest(request);
  if (!token) return null;
  const payload = await verifyDeviceToken(env, token);
  return payload?.uid || null;
}

export function newDeviceUid() {
  const bytes = new Uint8Array(12);
  crypto.getRandomValues(bytes);
  return [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

export function clientIp(request) {
  return (
    request.headers.get("cf-connecting-ip") ||
    request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    "local"
  );
}
