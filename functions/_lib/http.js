// Tiny HTTP helpers shared by Pages Functions.
import { GameError } from "./bp-engine.js";

export class ApiError extends Error {
  constructor(status, code, message, extra = undefined) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.extra = extra;
  }
}

const JSON_HEADERS = {
  "content-type": "application/json; charset=utf-8",
  "cache-control": "no-store, max-age=0",
  "x-content-type-options": "nosniff",
};

export function json(data, { status = 200, headers = {} } = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...JSON_HEADERS, ...headers },
  });
}

export function ok(data = {}) {
  return json({ ok: true, ...data });
}

export function errorResponse(error) {
  if (error instanceof ApiError) {
    return json({ ok: false, error: { code: error.code, message: error.message }, ...(error.extra || {}) }, { status: error.status });
  }
  if (error instanceof GameError) {
    return json({ ok: false, error: { code: error.code, message: error.message } }, { status: error.status || 400 });
  }
  console.error("[api] unhandled error", error?.stack || error);
  return json({ ok: false, error: { code: "INTERNAL_ERROR", message: "服务暂时开小差了，请稍后再试" } }, { status: 500 });
}

/** Wrap a Pages Function handler with consistent JSON error handling. */
export function guarded(handler) {
  return async (context) => {
    try {
      return await handler(context);
    } catch (error) {
      return errorResponse(error);
    }
  };
}

export async function readJson(request, { maxBytes = 16_384 } = {}) {
  const contentType = request.headers.get("content-type") || "";
  if (!contentType.toLowerCase().includes("application/json")) {
    throw new ApiError(415, "UNSUPPORTED_MEDIA_TYPE", "请求必须使用 application/json");
  }
  const text = await request.text();
  if (new TextEncoder().encode(text).length > maxBytes) {
    throw new ApiError(413, "PAYLOAD_TOO_LARGE", "请求内容过大");
  }
  if (!text.trim()) return {};
  let body;
  try {
    body = JSON.parse(text);
  } catch {
    throw new ApiError(400, "INVALID_JSON", "请求内容不是合法的 JSON");
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    throw new ApiError(400, "INVALID_BODY", "请求内容格式无效");
  }
  return body;
}

export function requireMethod(request, allowed) {
  const methods = Array.isArray(allowed) ? allowed : [allowed];
  if (!methods.includes(request.method)) {
    throw new ApiError(405, "METHOD_NOT_ALLOWED", "不支持的请求方法");
  }
}

export function stringField(body, name, { max = 200 } = {}) {
  const value = body?.[name];
  if (typeof value !== "string") throw new ApiError(400, "INVALID_FIELD", `字段 ${name} 无效`);
  const trimmed = value.trim();
  if (trimmed.length > max) throw new ApiError(400, "INVALID_FIELD", `字段 ${name} 过长`);
  return trimmed;
}

export function booleanField(body, name) {
  const value = body?.[name];
  if (typeof value !== "boolean") throw new ApiError(400, "INVALID_FIELD", `字段 ${name} 必须是布尔值`);
  return value;
}
