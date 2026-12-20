// Browser API client. Player/device tokens live in localStorage and are sent as headers only.
const DEVICE_STORAGE_KEY = "legacy-draft.device.v1";

export class ApiClientError extends Error {
  constructor(status, code, message, payload = null) {
    super(message || "请求失败");
    this.name = "ApiClientError";
    this.status = status;
    this.code = code || "REQUEST_FAILED";
    this.payload = payload;
  }
}

let deviceToken = null;

function readStorage(key) {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeStorage(key, value) {
  try {
    if (value === null || value === undefined) window.localStorage.removeItem(key);
    else window.localStorage.setItem(key, String(value));
  } catch {
    // WeChat private mode / storage full: keep the session in memory for this page.
  }
}

export function getDeviceToken() {
  if (!deviceToken) deviceToken = readStorage(DEVICE_STORAGE_KEY) || null;
  return deviceToken;
}

export function setDeviceToken(token) {
  deviceToken = token || null;
  writeStorage(DEVICE_STORAGE_KEY, deviceToken);
}

export async function apiRequest(path, { method = "POST", body, playerToken = null, timeoutMs = 16000, auth = true } = {}) {
  const headers = { Accept: "application/json" };
  if (body !== undefined) headers["Content-Type"] = "application/json";
  if (playerToken) headers["X-Player-Token"] = playerToken;
  const device = getDeviceToken();
  if (auth && device) headers["X-Device-Token"] = device;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let response;
  try {
    response = await fetch(path, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: controller.signal,
      cache: "no-store",
    });
  } catch (error) {
    if (error?.name === "AbortError") {
      throw new ApiClientError(408, "TIMEOUT", "请求超时了，请检查网络后重试");
    }
    throw new ApiClientError(0, "NETWORK", "网络连接失败，请检查网络后重试");
  } finally {
    clearTimeout(timer);
  }

  let payload = null;
  try {
    payload = await response.json();
  } catch {
    payload = null;
  }
  if (!response.ok || payload?.ok === false) {
    throw new ApiClientError(
      response.status,
      payload?.error?.code || `HTTP_${response.status}`,
      payload?.error?.message || `请求失败（${response.status}）`,
      payload,
    );
  }
  return payload;
}

/** Creates/resumes the anonymous device session. Failure is non-fatal in free mode. */
export async function initDeviceSession() {
  try {
    const payload = await apiRequest("/api/redeem", { method: "POST", body: { action: "session" }, timeoutMs: 12000 });
    if (payload.deviceToken) setDeviceToken(payload.deviceToken);
    return payload;
  } catch {
    return null;
  }
}

export async function redeemCode(code) {
  return apiRequest("/api/redeem", { method: "POST", body: { action: "redeem", code }, timeoutMs: 16000 });
}
