// 遗产征召 · Dota 1 6.83d 随机池 BP 模拟器 — mobile-first vanilla ES module SPA.
// All game state is authoritative on the Worker; this file renders it and manages
// player tokens, polling, timed-round ticks and AI/review orchestration.
import { HERO_BY_ID } from "./heroes.js";
import { apiRequest, initDeviceSession, redeemCode } from "./js/api.js";
import {
  DIMENSIONS,
  SIDE_EN,
  SIDE_LABEL,
  banSlots,
  computeHeroOutcomes,
  favoredLabel,
  formatDateTime,
  groupedPool,
  modeLabel,
  teamPickHeroes,
  timingLabel,
} from "./js/draft-utils.js";
import { buildReportText } from "./js/report-text.js";
import { generateReportCard } from "./js/report-card.js";

// ─────────────────────────────────────────────────────────────────────────────
// Tiny DOM helpers / static icon set
// ─────────────────────────────────────────────────────────────────────────────

const APP = document.getElementById("app");
const TOAST_ROOT = document.getElementById("toast-root");
const MODAL_ROOT = document.getElementById("modal-root");

const esc = (value) =>
  String(value ?? "").replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]));

const ICON_PATHS = {
  back: '<path d="M15 18l-6-6 6-6"/>',
  arrow: '<path d="M5 12h14M13 6l6 6-6 6"/>',
  enter: '<path d="M10 17l5-5-5-5M15 12H3M15 4h4a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-4"/>',
  bot: '<rect x="4" y="8" width="16" height="11" rx="3"/><path d="M12 4v4M8 12h.01M16 12h.01M9 16h6M2 13v2M22 13v2"/>',
  users: '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75"/>',
  copy: '<rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>',
  link: '<path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  infinity: '<path d="M6.5 9.5c-2 0-3.5 1.2-3.5 2.5s1.5 2.5 3.5 2.5c3.5 0 7.5-5 11-5 2 0 3.5 1.2 3.5 2.5s-1.5 2.5-3.5 2.5c-3.5 0-7.5-5-11-5z"/>',
  sparkles: '<path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8L12 3z"/><path d="M19 15l.9 2.1L22 18l-2.1.9L19 21l-.9-2.1L16 18l2.1-.9L19 15z"/>',
  check: '<path d="M20 6L9 17l-5-5"/>',
  close: '<path d="M18 6L6 18M6 6l12 12"/>',
  chevron: '<path d="M6 9l6 6 6-6"/>',
  refresh: '<path d="M20 11a8 8 0 0 0-14.5-4M4 4v4h4M4 13a8 8 0 0 0 14.5 4M20 20v-4h-4"/>',
  image: '<rect x="3" y="4" width="18" height="16" rx="3"/><circle cx="8.5" cy="9.5" r="1.5"/><path d="M21 15l-4.5-4.5L7 20"/>',
  home: '<path d="M3 11l9-8 9 8"/><path d="M5 10v10h14V10"/><path d="M10 20v-6h4v6"/>',
  bolt: '<path d="M13 2L4 14h7l-1 8 9-12h-7l1-8z"/>',
  alert: '<path d="M12 9v4M12 17h.01"/><path d="M10.3 3.9L2.6 17a2 2 0 0 0 1.7 3h15.4a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z"/>',
  ticket: '<path d="M3 9a2 2 0 0 0 0 4v5h18v-5a2 2 0 0 1 0-4V4H3v5z"/><path d="M13 4v2M13 11v2M13 18v2"/>',
  play: '<path d="M7 4l13 8-13 8V4z"/>',
  music: '<path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/>',
  musicOff: '<path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/><path d="M3 3l18 18"/>',
};

function icon(name, className = "") {
  return `<svg class="icon ${className}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${ICON_PATHS[name] || ""}</svg>`;
}

function spinner(extra = "") {
  return `<span class="spinner ${extra}" aria-hidden="true"></span>`;
}

function emblemSvg() {
  return `<svg class="brand-emblem" viewBox="0 0 80 80" aria-hidden="true">
    <defs>
      <linearGradient id="ld-shield" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#20304d"/><stop offset="1" stop-color="#0b1220"/></linearGradient>
      <linearGradient id="ld-gold" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#fff1c8"/><stop offset="1" stop-color="#d99d45"/></linearGradient>
    </defs>
    <path d="M40 4l28 11v21c0 17-11.5 29-28 36C23.5 65 12 53 12 36V15L40 4z" fill="url(#ld-shield)" stroke="url(#ld-gold)" stroke-width="2"/>
    <path d="M26 27l28 28M54 27L26 55" stroke="url(#ld-gold)" stroke-width="1.8" opacity=".20"/>
    <text x="40" y="48" text-anchor="middle" font-family="Arial, Helvetica, sans-serif" font-size="25" font-weight="900" fill="url(#ld-gold)" letter-spacing="1">BP</text>
    <circle cx="40" cy="61" r="1.8" fill="#f2c66d"/>
  </svg>`;
}

// ─────────────────────────────────────────────────────────────────────────────
// Local storage sessions
// ─────────────────────────────────────────────────────────────────────────────

const STORAGE = {
  ai: "legacy-draft.ai-session.v1",
  rooms: "legacy-draft.rooms.v1",
  bgm: "legacy-draft.bgm.v1",
};

function readRaw(key) {
  try { return window.localStorage.getItem(key); } catch { return null; }
}
function writeRaw(key, value) {
  try { if (value === null || value === undefined) window.localStorage.removeItem(key); else window.localStorage.setItem(key, value); } catch { /* private mode */ }
}
function readJson(key, fallback) {
  const raw = readRaw(key);
  if (!raw) return fallback;
  try { return JSON.parse(raw) ?? fallback; } catch { return fallback; }
}
function loadAiSession() {
  const s = readJson(STORAGE.ai, null);
  return s && typeof s === "object" && s.token && s.gameId ? s : null;
}
function saveAiSession(session) {
  writeRaw(STORAGE.ai, JSON.stringify({ ...(loadAiSession() || {}), ...session, updatedAt: Date.now() }));
}
function clearAiSession() {
  writeRaw(STORAGE.ai, null);
}
function loadRoomSessions() {
  const all = readJson(STORAGE.rooms, {});
  return all && typeof all === "object" && !Array.isArray(all) ? all : {};
}
function getRoomSession(code) {
  const s = loadRoomSessions()[code];
  return s && s.token ? { ...s, code } : null;
}
function saveRoomSession(code, data) {
  const all = loadRoomSessions();
  all[code] = { ...(all[code] || {}), ...data, updatedAt: Date.now() };
  const entries = Object.entries(all).sort((a, b) => (b[1].updatedAt || 0) - (a[1].updatedAt || 0)).slice(0, 8);
  writeRaw(STORAGE.rooms, JSON.stringify(Object.fromEntries(entries)));
}
function clearRoomSession(code) {
  const all = loadRoomSessions();
  if (!(code in all)) return;
  delete all[code];
  writeRaw(STORAGE.rooms, JSON.stringify(all));
}
function latestRoomSession() {
  const entries = Object.entries(loadRoomSessions());
  if (!entries.length) return null;
  entries.sort((a, b) => (b[1].updatedAt || 0) - (a[1].updatedAt || 0));
  const [code, s] = entries[0];
  return s && s.token ? { ...s, code } : null;
}

// ─────────────────────────────────────────────────────────────────────────────
// App state / networking flags
// ─────────────────────────────────────────────────────────────────────────────

function emptyGame() {
  return { mode: null, state: null, id: null, token: null, roomCode: null, side: null, isHost: false, clockOffset: 0 };
}

const FEEDBACK_MAX_CHARS = 600;
const FEEDBACK_MAX_ROUNDS = 3;
const ROOM_POLL_MS = 1000;

const ui = {
  screen: "boot",
  busy: null,
  aiSide: "radiant",
  aiTimed: true,
  roomSide: "radiant",
  roomTimed: true,
  roomTab: "create",
  joinCode: "",
  roomFromInvite: false,
  selected: [],
  pendingMove: null,
  moveSending: false,
  cardBusy: false,
  modal: null,
  redeemError: "",
  redeemInput: "",
  reviewNotice: "",
  feedbackPromptedKey: null,
  feedbackDraft: "",
  feedbackError: "",
  billing: { mode: "free", credits: 0, totalSpent: 0, totalRedeemed: 0, pricing: null },
};

let game = emptyGame();
let generation = 0;

function freshNet() {
  return {
    pollInFlight: false,
    lastPollAt: 0,
    aiInFlight: false,
    lastAiAttempt: 0,
    refreshInFlight: false,
    deadlineHandled: null,
    reviewInFlight: false,
    feedbackInFlight: false,
    lastReviewAttempt: 0,
    reviewBlocked: false,
    reviewNetworkRetries: 0,
    moveInFlight: false,
  };
}
let net = freshNet();

function billingIsPaid() {
  return ui.billing?.mode === "paid";
}

function opponentSide(side) {
  return side === "radiant" ? "dire" : "radiant";
}

function feedbackStatusFor(state, side) {
  const status = state?.feedback?.responses?.[side];
  return status === "submitted" || status === "skipped" ? status : "waiting";
}

function feedbackRemaining(state) {
  return Math.max(0, FEEDBACK_MAX_ROUNDS - (state?.feedbackRound || 0));
}

function feedbackRoomHint(state) {
  if (feedbackStatusFor(state, game.side) !== "waiting") return "你的反馈已经记录。";
  if (game.mode !== "friend") return "提交后 AI 会重新分析，并逐条回应你的意见。";
  if (!state.feedback) return "提交后会先等对方回应；双方都提交或跳过后，AI 才会合并意见重新分析。";
  const other = feedbackStatusFor(state, opponentSide(game.side));
  if (other === "submitted") return "对方已经提交了反馈，现在轮到你了；你也可以跳过，让 AI 只按对方的意见重新分析。";
  if (other === "skipped") return "对方已跳过；提交后 AI 会按你的反馈重新分析。";
  return "双方都提交或跳过后，AI 才会合并意见重新分析。";
}

function updateFeedbackModalHint(state) {
  const hint = document.querySelector("[data-feedback-hint]");
  if (hint) hint.textContent = feedbackRoomHint(state);
}

function canSkipPendingFeedback(state) {
  return game.mode === "friend" && state?.feedback?.status === "collecting" && feedbackStatusFor(state, game.side) === "waiting";
}

/** Paid mode keeps the credit badge in sync after a start/review charge. */
async function refreshBillingQuiet() {
  if (!billingIsPaid()) return;
  try {
    const session = await initDeviceSession();
    if (session?.quota) ui.billing = { ...ui.billing, ...session.quota };
  } catch {
    // Stale badge only; the server remains authoritative for the next 402/charge.
  }
}

// ── Background music ─────────────────────────────────────────────────────────
// Default track: an original, algorithmic dark-fantasy loop generated by
// scripts/generate-bgm.mjs (public/audio/legacy-draft-theme.mp3). Not a copy of any
// Blizzard / Valve / commercial track. Replace that MP3 with your own authorised file to change it.
// Browsers and WeChat block audio until a user gesture; every real tap retries play().

const BGM_SRC = "/audio/legacy-draft-theme.mp3";
const bgm = {
  audio: null,
  enabled: readRaw(STORAGE.bgm) !== "off",
};

function bgmToggleLabel() {
  return bgm.enabled ? "关闭背景音乐" : "开启背景音乐";
}

function bgmButtonHtml() {
  const label = bgmToggleLabel();
  return `<button type="button" class="bgm-toggle ${bgm.enabled ? "is-on" : ""}" data-action="toggle-bgm" aria-pressed="${bgm.enabled}" aria-label="${label}" title="${label}">${icon(bgm.enabled ? "music" : "musicOff")}</button>`;
}

function getBgmAudio() {
  if (bgm.audio) return bgm.audio;
  if (typeof Audio === "undefined") return null;
  const audio = new Audio(BGM_SRC);
  audio.loop = true;
  audio.preload = "auto";
  audio.volume = 0.4;
  audio.playsInline = true;
  audio.setAttribute("playsinline", "");
  audio.addEventListener("error", () => console.warn("[bgm] audio asset failed to load"));
  bgm.audio = audio;
  return audio;
}

function tryStartBgm() {
  if (!bgm.enabled) return;
  const audio = getBgmAudio();
  if (!audio || !audio.paused) return;
  try {
    const promise = audio.play();
    if (promise && typeof promise.catch === "function") promise.catch(() => {});
  } catch {
    /* autoplay blocked: the next real tap calls play() again */
  }
}

function pauseBgm() {
  if (bgm.audio && !bgm.audio.paused) {
    try { bgm.audio.pause(); } catch { /* ignore */ }
  }
}

function updateBgmButtons() {
  const label = bgmToggleLabel();
  document.querySelectorAll(".bgm-toggle").forEach((btn) => {
    btn.classList.toggle("is-on", bgm.enabled);
    btn.setAttribute("aria-pressed", String(bgm.enabled));
    btn.setAttribute("aria-label", label);
    btn.setAttribute("title", label);
    btn.innerHTML = icon(bgm.enabled ? "music" : "musicOff");
  });
}

function setBgmEnabled(enabled) {
  bgm.enabled = Boolean(enabled);
  writeRaw(STORAGE.bgm, bgm.enabled ? "on" : "off");
  if (bgm.enabled) tryStartBgm();
  else pauseBgm();
  updateBgmButtons();
}

function setupBgmUnlock() {
  if (bgm.enabled) getBgmAudio();
  const unlock = () => {
    if (bgm.enabled && !document.hidden) tryStartBgm();
  };
  document.addEventListener("pointerdown", unlock, { capture: true, passive: true });
  document.addEventListener("touchend", unlock, { capture: true, passive: true });
  document.addEventListener("click", unlock, { capture: true });
  document.addEventListener("keydown", unlock, { capture: true });
  // Optional WeChat bridge hint: allows audio to start as soon as the bridge is ready.
  const viaWeixin = () => {
    if (!bgm.enabled) return;
    try {
      if (window.WeixinJSBridge && typeof window.WeixinJSBridge.invoke === "function") {
        window.WeixinJSBridge.invoke("getNetworkType", {}, () => tryStartBgm());
      }
    } catch { /* optional */ }
  };
  if (window.WeixinJSBridge) viaWeixin();
  else document.addEventListener("WeixinJSBridgeReady", viaWeixin, { once: true });
}

function resetNet() {
  net = freshNet();
}

function newActionId() {
  try {
    if (globalThis.crypto?.randomUUID) return crypto.randomUUID();
  } catch { /* fallthrough */ }
  const bytes = new Uint8Array(12);
  (globalThis.crypto || window.msCrypto).getRandomValues(bytes);
  return [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
}

// ─────────────────────────────────────────────────────────────────────────────
// Toasts / copy / modal
// ─────────────────────────────────────────────────────────────────────────────

const toastSeen = new Map();

function showToast(message, type = "info", duration = 2800) {
  if (!message || !TOAST_ROOT) return;
  const el = document.createElement("div");
  el.className = `toast toast-${type}`;
  el.textContent = String(message);
  TOAST_ROOT.appendChild(el);
  while (TOAST_ROOT.children.length > 3) TOAST_ROOT.firstElementChild?.remove();
  window.setTimeout(() => {
    el.classList.add("is-leaving");
    window.setTimeout(() => el.remove(), 230);
  }, duration);
}

function showToastOnce(key, message, type = "info", duration = 3000) {
  const now = Date.now();
  if (now - (toastSeen.get(key) || 0) < 5000) return;
  toastSeen.set(key, now);
  showToast(message, type, duration);
}

async function copyText(text) {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch { /* fall through to textarea method */ }
  try {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "");
    ta.style.position = "fixed";
    ta.style.top = "-2000px";
    ta.style.left = "-2000px";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.focus();
    ta.select();
    ta.setSelectionRange(0, ta.value.length);
    const ok = document.execCommand("copy");
    ta.remove();
    return ok;
  } catch {
    return false;
  }
}

function openManualCopy(text, title = "手动复制") {
  ui.modal = { type: "copy", title, text };
  renderModal();
}

async function copyWithFallback(text, { successMessage = "已复制", manualTitle = "手动复制", type = "success" } = {}) {
  const ok = await copyText(text);
  if (ok) showToast(successMessage, type);
  else openManualCopy(text, manualTitle);
}

function closeModal() {
  ui.modal = null;
  renderModal();
  refreshCountdown();
}

function renderModal() {
  if (!MODAL_ROOT) return;
  const modal = ui.modal;
  document.documentElement.classList.toggle("modal-open", Boolean(modal));
  if (!modal) {
    MODAL_ROOT.innerHTML = "";
    return;
  }
  if (modal.type === "feedback") {
    const value = ui.feedbackDraft || "";
    const count = Array.from(value).length;
    const state = game.state;
    const isFriend = game.mode === "friend";
    const canSkip = canSkipPendingFeedback(state);
    const hint = feedbackRoomHint(state);
    const secondaryLabel = canSkip ? "跳过，不补充" : "算了，不反馈";
    const submitLabel = canSkip ? "提交我的反馈" : isFriend ? "提交反馈" : "提交反馈，让 AI 重新分析";
    const round = state?.feedback?.round || (state?.feedbackRound || 0) + 1;
    const remaining = feedbackRemaining(state);
    MODAL_ROOT.innerHTML = `<div class="modal-backdrop" id="modal-backdrop">
      <div class="modal-sheet feedback-sheet" role="dialog" aria-modal="true" aria-labelledby="feedback-title">
        <div class="modal-head">
          <div><div class="eyebrow">FEEDBACK · ROUND ${round}</div><h3 class="modal-title" id="feedback-title">不服！说说哪里不对</h3></div>
          <button type="button" class="icon-btn" data-action="close-modal" aria-label="关闭">${icon("close")}</button>
        </div>
        <p class="analysis-copy">AI 没真正打过 Dota，你的观察可能比它更准。指出它漏掉或判断错的地方；它会重新分析、逐条回应你的意见，并给出新结果。</p>
        ${feedbackLineupsHtml(state)}
        <textarea class="analysis-input feedback-input" id="feedback-input" data-feedback-input maxlength="${FEEDBACK_MAX_CHARS}" placeholder="例如：你把近卫的对线优势看低了，这个阵容其实拖不到后期；真正决定胜负的是……" aria-label="不服的理由">${esc(value)}</textarea>
        <div class="analysis-meta"><span data-feedback-hint>${esc(hint)}</span><span class="analysis-counter" data-feedback-count>${count} / ${FEEDBACK_MAX_CHARS}</span></div>
        ${ui.feedbackError ? `<p class="form-error" role="alert">${esc(ui.feedbackError)}</p>` : ""}
        <div class="analysis-actions feedback-actions">
          <button type="button" class="btn btn-ghost" data-action="feedback-secondary">${secondaryLabel}</button>
          <button type="button" class="btn btn-primary" data-action="feedback-submit">${icon("sparkles")} ${submitLabel}</button>
        </div>
        <p class="modal-tip">反馈会发送给 AI 重新分析${isFriend ? "，AI 的回应会显示在双方的结果页上" : ""}；请勿填写敏感个人信息。还可反馈 ${remaining} 次。</p>
      </div>
    </div>`;
    return;
  }
  if (modal.type === "card") {
    MODAL_ROOT.innerHTML = `<div class="modal-backdrop" id="modal-backdrop">
      <div class="modal-sheet card-sheet" role="dialog" aria-modal="true" aria-label="战报卡片图片">
        <div class="modal-head">
          <div><div class="eyebrow">LONG IMAGE · 已生成</div><h3 class="modal-title">长按图片保存到相册</h3></div>
          <button type="button" class="icon-btn" data-action="close-modal" aria-label="关闭">${icon("close")}</button>
        </div>
        <div class="card-image-wrap"><img class="report-card-img" src="${esc(modal.dataUrl)}" alt="Dota 1 6.83d BP 战报卡片" draggable="false"></div>
        <p class="modal-tip">在微信里长按图片即可保存到手机。<br>如果长按没有反应，请先点按图片放大后再长按，或直接截屏保存。</p>
      </div>
    </div>`;
    return;
  }
  if (modal.type === "redeem") {
    MODAL_ROOT.innerHTML = `<div class="modal-backdrop" id="modal-backdrop">
      <div class="modal-sheet redeem-sheet" role="dialog" aria-modal="true" aria-label="兑换次数">
        <div class="modal-head">
          <div><div class="eyebrow">REDEEM CODE</div><h3 class="modal-title">兑换卡密</h3></div>
          <button type="button" class="icon-btn" data-action="close-modal" aria-label="关闭">${icon("close")}</button>
        </div>
        <p class="redeem-balance">当前剩余 <b>${esc(ui.billing.credits ?? 0)}</b> 次 AI 对局额度</p>
        <form class="redeem-form" data-form="redeem" novalidate>
          <input class="field-input" data-redeem-code name="code" value="${esc(ui.redeemInput)}" placeholder="DP-XXXX-XXXX-XXXX" autocomplete="off" autocapitalize="characters" spellcheck="false" aria-label="卡密">
          <button type="submit" class="btn btn-primary btn-small" data-redeem-submit>兑换</button>
        </form>
        ${ui.redeemError ? `<p class="form-error" role="alert">${esc(ui.redeemError)}</p>` : ""}
        <p class="modal-tip">卡密一次性使用，兑换后立即计入当前设备。</p>
      </div>
    </div>`;
    return;
  }
  if (modal.type === "copy") {
    MODAL_ROOT.innerHTML = `<div class="modal-backdrop" id="modal-backdrop">
      <div class="modal-sheet copy-sheet" role="dialog" aria-modal="true" aria-label="${esc(modal.title)}">
        <div class="modal-head">
          <div><div class="eyebrow">MANUAL COPY</div><h3 class="modal-title">${esc(modal.title)}</h3></div>
          <button type="button" class="icon-btn" data-action="close-modal" aria-label="关闭">${icon("close")}</button>
        </div>
        <p class="modal-tip copy-tip">当前浏览器不允许自动复制，请长按下方文字区域，选择“全选”再“复制”。</p>
        <textarea class="manual-copy-area" id="manual-copy-text" readonly>${esc(modal.text)}</textarea>
        <div class="manual-copy-actions">
          <button type="button" class="btn btn-primary btn-block btn-small" data-action="retry-manual-copy">${icon("copy")} 再试一次自动复制</button>
        </div>
      </div>
    </div>`;
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Shared template fragments
// ─────────────────────────────────────────────────────────────────────────────

function sideName(side) {
  return SIDE_LABEL[side] || "";
}

function topbarHtml({ title, sub = "", backAction = "go-home", right = "" }) {
  return `<header class="topbar">
    <button type="button" class="icon-btn" data-action="${esc(backAction)}" aria-label="返回">${icon("back")}</button>
    <div class="topbar-center">
      <div class="topbar-title">${esc(title)}</div>
      ${sub ? `<div class="topbar-sub">${esc(sub)}</div>` : ""}
    </div>
    <div class="topbar-right">${right || ""}${bgmButtonHtml()}</div>
  </header>`;
}

function billingChipHtml() {
  if (billingIsPaid()) {
    return `<button type="button" class="quota-chip" data-action="open-redeem">${icon("ticket", "icon-xs")} 剩余 ${esc(ui.billing.credits ?? 0)} 次</button>`;
  }
  return '<span class="free-chip"><span class="live-dot"></span>全功能限免中</span>';
}

function sideOptionHtml(mode, side, active) {
  const sub = side === "radiant" ? "Sentinel · 先手" : "Scourge · 后手";
  return `<button type="button" class="side-option ${side} ${active ? "is-active" : ""}" data-action="choose-${mode}-side" data-side="${side}" aria-pressed="${active}">
    <span class="side-sigil">${side === "radiant" ? "近" : "天"}</span>
    <span class="side-option-copy"><b>${sideName(side)}</b><small>${sub}</small></span>
    <i class="radio-dot" aria-hidden="true"></i>
  </button>`;
}

function timingOptionHtml(mode, timed, current) {
  const active = timed === current;
  return `<button type="button" class="seg-option ${active ? "is-active" : ""}" data-action="choose-${mode}-timed" data-timed="${timed}" aria-pressed="${active}">
    <span class="seg-title">${icon(timed ? "clock" : "infinity", "icon-xs")} ${timed ? "限时 60 秒" : "不限时"}</span>
    <span class="seg-sub">${timed ? "每回合倒计时，超时随机" : "慢慢想，不催你"}</span>
  </button>`;
}

function orderFlowHtml() {
  const groups = [
    { label: "Ban", tokens: [["近", "radiant"], ["天", "dire"], ["近", "radiant"], ["天", "dire"]] },
    { label: "Pick", tokens: [["近 1", "radiant"], ["天 2", "dire"], ["近 2", "radiant"], ["天 2", "dire"], ["近 2", "radiant"], ["天 1", "dire"]] },
  ];
  return `<div class="order-flow">${groups
    .map(
      (group) =>
        `<div class="order-group"><span class="order-label">${group.label}</span>${group.tokens
          .map(([label, side]) => `<span class="order-token ${side}">${label}</span>`)
          .join("")}</div>`,
    )
    .join("")}</div>`;
}

// ─────────────────────────────────────────────────────────────────────────────
// Screen: boot / home
// ─────────────────────────────────────────────────────────────────────────────

function screenBoot() {
  return `<div class="screen boot-screen"><div class="boot-mark">${emblemSvg()}</div><div class="boot-title">遗产征召</div><div class="boot-sub">正在展开 6.83d 的征召桌…</div><div class="boot-bar"><span></span></div></div>`;
}

function resumeHtml() {
  const ai = loadAiSession();
  const room = latestRoomSession();
  if (!ai && !room) return "";
  const cards = [];
  if (ai) {
    cards.push(`<button type="button" class="resume-card" data-action="resume-ai">
      <span class="resume-icon">${icon("bot")}</span>
      <span class="resume-main"><span class="resume-title">继续人机对局</span><span class="resume-sub">你执掌${sideName(ai.side)} · 回到 BP 桌面</span></span>
      ${icon("arrow", "resume-arrow")}
    </button>`);
  }
  if (room) {
    cards.push(`<button type="button" class="resume-card" data-action="resume-room" data-code="${esc(room.code)}">
      <span class="resume-icon">${icon("users")}</span>
      <span class="resume-main"><span class="resume-title">继续好友房 ${esc(room.code)}</span><span class="resume-sub">你是${sideName(room.side)} · ${room.isHost ? "房主" : "好友"}</span></span>
      ${icon("arrow", "resume-arrow")}
    </button>`);
  }
  return `<section class="resume-stack"><div class="mini-label">上一局还在等你</div>${cards.join("")}</section>`;
}

function screenHome() {
  return `<div class="screen home-screen">
    <div class="home-topline">
      <span class="patch-chip">DOTA 1 · 6.83d</span>
      <div class="home-topline-right">${billingChipHtml()}${bgmButtonHtml()}</div>
    </div>
    <header class="hero-head">
      <div class="brand-row">
        ${emblemSvg()}
        <div class="brand-text"><div class="brand-eyebrow">LEGACY DRAFT</div><div class="brand-name">遗产征召</div></div>
      </div>
      <h1 class="home-title">28 人随机池<br><span class="gold-text">BP 模拟器</span></h1>
      <p class="hero-copy">重回 6.83 的夏天。112 名英雄里随机抽出 28 人，人机过招，或约上好友，来一局真正的队长征召。</p>
      <div class="stat-strip">
        <div class="stat-item"><div class="stat-value">112</div><div class="stat-label">6.83d 英雄全库</div></div>
        <div class="stat-item"><div class="stat-value">28</div><div class="stat-label">每局完全随机</div></div>
        <div class="stat-item"><div class="stat-value">4<span class="stat-plus">+</span>10</div><div class="stat-label">Ban / Pick 人次</div></div>
      </div>
    </header>
    <main class="home-main">
      ${resumeHtml()}
      <div class="mode-stack">
        <button type="button" class="mode-card mode-ai" data-action="open-ai-setup">
          <span class="mode-icon">${icon("bot")}</span>
          <span class="mode-body">
            <span class="mode-meta">SOLO · AI COACH</span>
            <span class="mode-title">人机对战</span>
            <span class="mode-copy">选边、选时限，与 6.83 AI 教练过招。每次 Ban / Pick 都有实时锐评，终局自动复盘。</span>
            <span class="mode-tags"><span class="mini-tag">实时锐评</span><span class="mini-tag">五维评分</span><span class="mini-tag">胜率预测</span></span>
          </span>
          <span class="mode-arrow">${icon("arrow")}</span>
        </button>
        <button type="button" class="mode-card mode-friend" data-action="open-room-menu">
          <span class="mode-icon">${icon("users")}</span>
          <span class="mode-body">
          <span class="mode-meta">FRIEND ROOM · 1s SYNC</span>
            <span class="mode-title">好友约战</span>
            <span class="mode-copy">生成 6 位房间号发给微信好友。两台手机每约 1 秒同步，轮流执掌近卫与天灾。</span>
            <span class="mode-tags"><span class="mini-tag">房间号分享</span><span class="mini-tag">选边</span><span class="mini-tag">终局 AI 复盘</span></span>
          </span>
          <span class="mode-arrow">${icon("arrow")}</span>
        </button>
      </div>
      <details class="panel rules-panel">
        <summary class="rules-summary">
          <span class="rules-title">规则速览</span>
          <span class="rules-hint">28 人全随机 · 4 Ban · 10 Pick</span>
          ${icon("chevron", "chev")}
        </summary>
        <div class="rules-body">
          <div class="rule-item"><span class="rule-num">01</span><div><b>28 人全部随机</b><p>从 112 名 6.83d 英雄里等概率抽 28 人，不按属性或位置定额，完全随机。</p></div></div>
          <div class="rule-item"><span class="rule-num">02</span><div><b>先 Ban 后 Pick</b><p>近卫 Ban → 天灾 Ban → 近卫 Ban → 天灾 Ban，然后按 1‑2‑2‑2‑2‑1 选 10 人。</p></div></div>
          <div class="rule-item"><span class="rule-num">03</span><div><b>连选与计时</b><p>连选两人在同一回合一次确认。限时模式每回合 60 秒，超时由服务端随机锁定。</p></div></div>
          ${orderFlowHtml()}
        </div>
      </details>
    </main>
    <footer class="home-footer"><p>非官方粉丝作品 · 仅供娱乐</p><p>英雄头像与名称版权归原权利人所有</p><p>BGM 可在右上角开关</p></footer>
  </div>`;
}

// ─────────────────────────────────────────────────────────────────────────────
// Screens: setup / room menu / lobby
// ─────────────────────────────────────────────────────────────────────────────

function screenAiSetup() {
  const busy = ui.busy === "start-ai";
  return `<div class="screen setup-screen">
    ${topbarHtml({ title: "人机对战", sub: "AI COACH · 6.83d", backAction: "go-home", right: `<span class="top-chip">${ui.aiTimed ? "限时" : "不限时"}</span>` })}
    <div class="setup-head">
      <div class="eyebrow">SOLO · VS AI COACH</div>
      <h1 class="setup-title">先选阵营，<br><span class="gold-text">再定节奏。</span></h1>
      <p class="setup-copy">你执掌一方，AI 教练执掌另一方。它的每一次 Ban / Pick 都会给出一句 6.83 思路锐评。</p>
    </div>
    <section class="panel form-panel">
      <div class="field-label">你执掌的阵营</div>
      <div class="side-picker">${sideOptionHtml("ai", "radiant", ui.aiSide === "radiant")}${sideOptionHtml("ai", "dire", ui.aiSide === "dire")}</div>
      <div class="field-label">对局计时</div>
      <div class="segmented">${timingOptionHtml("ai", true, ui.aiTimed)}${timingOptionHtml("ai", false, ui.aiTimed)}</div>
      <p class="field-hint">${ui.aiTimed ? "每个属于你的决策回合限时 60 秒；超时由服务端从剩余英雄中随机锁定。AI 思考不计时。" : "没有倒计时，可以慢慢研究阵容。AI 回合只展示思考状态。"}</p>
      <button type="button" class="btn btn-primary btn-block start-btn" data-action="start-ai" ${busy ? "disabled" : ""}>
        ${busy ? `${spinner("sm")} 正在布置英雄池…` : `${icon("bolt")} 开始 BP`}
      </button>
    </section>
    <p class="micro-copy">全功能限免中 · 随时可以回到首页，之后再继续</p>
  </div>`;
}

function screenRoomMenu() {
  const tabs = `<div class="tabs" role="tablist" aria-label="好友约战">
    <button type="button" role="tab" aria-selected="${ui.roomTab === "create"}" class="tab-btn ${ui.roomTab === "create" ? "is-active" : ""}" data-action="room-tab" data-tab="create">创建房间</button>
    <button type="button" role="tab" aria-selected="${ui.roomTab === "join"}" class="tab-btn ${ui.roomTab === "join" ? "is-active" : ""}" data-action="room-tab" data-tab="join">加入房间</button>
  </div>`;
  let body = "";
  if (ui.roomTab === "create") {
    const busy = ui.busy === "create-room";
    body = `<section class="panel form-panel">
      <div class="field-label">你执掌的阵营</div>
      <div class="side-picker">${sideOptionHtml("room", "radiant", ui.roomSide === "radiant")}${sideOptionHtml("room", "dire", ui.roomSide === "dire")}</div>
      <div class="field-label">对局计时</div>
      <div class="segmented">${timingOptionHtml("room", true, ui.roomTimed)}${timingOptionHtml("room", false, ui.roomTimed)}</div>
      <p class="field-hint">${ui.roomTimed ? "每个决策回合限时 60 秒，超时由服务端随机锁定本回合所需英雄。" : "没有倒计时，适合和朋友慢慢讨论阵容。"} 双方到齐后由房主开始 BP。</p>
      <button type="button" class="btn btn-primary btn-block start-btn" data-action="create-room" ${busy ? "disabled" : ""}>
        ${busy ? `${spinner("sm")} 正在创建房间…` : `${icon("users")} 创建房间，邀请好友`}
      </button>
    </section>`;
  } else {
    const busy = ui.busy === "join-room";
    body = `<section class="panel form-panel">
      ${ui.roomFromInvite ? `<div class="invite-banner">${icon("users", "icon-xs")} 你收到了一份好友约战邀请，房间号已填好。</div>` : ""}
      <form class="join-form" data-form="join" novalidate>
        <label class="field-label" for="room-code-input">输入 6 位房间号</label>
        <input id="room-code-input" class="code-input" data-join-code name="code" value="${esc(ui.joinCode)}" placeholder="ABC234" maxlength="6" autocomplete="off" autocapitalize="characters" spellcheck="false" inputmode="latin" aria-label="6 位房间号">
        <p class="field-hint">房间号只包含大写字母和数字，不含 0 / O / 1 / I / L。加入后双方到齐，由房主开始 BP。</p>
        <button type="submit" class="btn btn-primary btn-block start-btn join-submit" data-join-submit ${ui.joinCode.length !== 6 || busy ? "disabled" : ""}>
          ${busy ? `${spinner("sm")} 正在加入…` : `${icon("enter")} 加入房间`}
        </button>
      </form>
    </section>`;
  }
  return `<div class="screen setup-screen">
    ${topbarHtml({ title: "好友约战", sub: "FRIEND ROOM · 1s SYNC", backAction: "go-home", right: `<span class="top-chip">${ui.roomTimed ? "限时" : "不限时"}</span>` })}
    <div class="setup-head">
      <div class="eyebrow">PRIVATE ROOM · SHARE A CODE</div>
      <h1 class="setup-title">把房间号，<br><span class="gold-text">丢进微信群里。</span></h1>
      <p class="setup-copy">一人建房，一人加入。两台手机约每 1 秒同步一次 BP 状态，选边、Ban/Pick 和终局复盘都在云端完成。</p>
    </div>
    ${tabs}
    ${body}
    <p class="micro-copy">房间会保留 24 小时 · 全功能限免中</p>
  </div>`;
}

function seatCardHtml(state, side) {
  const joined = Boolean(state.players?.[side]);
  const isHostSide = state.hostSide === side;
  const isMe = state.you?.side === side;
  return `<div class="seat-card ${side} ${joined ? "is-joined" : "is-empty"}">
    <div class="seat-head"><span class="seat-side">${sideName(side)}</span><span class="seat-role">${isHostSide ? "房主" : "好友"}</span></div>
    <div class="seat-tags">${joined ? `<span class="seat-tag">${isHostSide ? "发起人" : "已加入"}</span>` : `<span class="seat-tag">虚位以待</span>`}${isMe ? '<span class="seat-tag is-you">你</span>' : ""}</div>
    <div class="seat-state">${joined ? `${icon("check", "icon-xs")} 已就位` : `${spinner("sm")} 等待加入`}</div>
  </div>`;
}

function screenLobby() {
  const s = game.state;
  const code = game.roomCode || s.code;
  let status = "";
  if (s.status === "waiting") {
    status = `<div class="lobby-status">${spinner()}<div><strong>等待另一位队长加入…</strong><br>把房间号或邀请发给好友，TA 打开链接即可入座。</div></div>`;
  } else if (s.status === "ready") {
    if (s.you?.isHost) {
      const busy = ui.busy === "start-room";
      status = `<button type="button" class="btn btn-primary btn-block lobby-start" data-action="start-room" ${busy ? "disabled" : ""}>${busy ? `${spinner("sm")} 正在开始…` : `${icon("bolt")} 双方就位，开始 BP`}</button>
        <p class="lobby-note">${esc(timingLabel(s))} · 点击后立即开始计时与 Ban/Pick</p>`;
    } else {
      status = `<div class="lobby-status">${spinner()}<div><strong>双方已就位</strong><br>等待房主开始 BP，页面会自动同步。</div></div>`;
    }
  } else {
    status = `<div class="lobby-status">${spinner()}<div>正在同步对局…</div></div>`;
  }
  return `<div class="screen lobby-screen">
    ${topbarHtml({ title: "好友房间", sub: "WAITING ROOM", backAction: "leave-to-home", right: `<span class="top-chip">${s.timed ? "限时" : "不限时"}</span>` })}
    <section class="panel lobby-card">
      <div class="eyebrow">ROOM CODE</div>
      <div class="room-code" aria-label="房间号 ${esc(code)}">${esc(code)}</div>
      <p class="lobby-copy">把这串字符发给好友，或者直接发送邀请链接。</p>
      <div class="lobby-actions">
        <button type="button" class="btn btn-soft btn-compact" data-action="copy-invite">${icon("copy", "icon-xs")} 复制邀请文案</button>
        <button type="button" class="btn btn-soft btn-compact" data-action="copy-link">${icon("link", "icon-xs")} 复制链接</button>
      </div>
      <div class="lobby-seats">${seatCardHtml(s, "radiant")}${seatCardHtml(s, "dire")}</div>
      ${status}
    </section>
    <p class="micro-copy">房间状态约每 1 秒自动同步 · 退出后可在首页继续这间房</p>
  </div>`;
}

// ─────────────────────────────────────────────────────────────────────────────
// Heroes / draft pieces
// ─────────────────────────────────────────────────────────────────────────────

function heroTileHtml(hero, outcome, { interactive = false, disabled = false, selected = false } = {}) {
  const classes = ["hero-tile"];
  if (outcome) classes.push("is-locked", outcome.kind === "ban" ? "is-banned" : "is-picked", outcome.side);
  if (selected) classes.push("is-selected");
  if (!interactive) classes.push("is-static");
  const stateHtml = outcome
    ? `<span class="hero-state">${esc(outcome.label)}</span>`
    : interactive
      ? `<span class="hero-pos">${esc(hero.positions.join(" · "))}</span>`
      : '<span class="hero-state is-unpicked">未选</span>';
  const inner = `<span class="hero-pic">
      <span class="avatar-fallback attr-${hero.attr}">${esc(Array.from(hero.name)[0] || "?")}</span>
      <img src="${esc(hero.avatar)}" alt="" loading="lazy" decoding="async" draggable="false">
      ${outcome?.kind === "ban" ? '<span class="ban-stamp">BAN</span>' : ""}
      ${selected ? `<span class="selected-mark">${icon("check", "icon-xs")}</span>` : ""}
    </span>
    <span class="hero-name">${esc(hero.name)}</span>
    ${stateHtml}`;
  if (interactive) {
    return `<button type="button" class="${classes.join(" ")}" data-action="select-hero" data-hero="${esc(hero.id)}" aria-pressed="${selected}" ${disabled ? "disabled" : ""}>${inner}</button>`;
  }
  return `<div class="${classes.join(" ")}">${inner}</div>`;
}

function teamBoardHtml(state, side) {
  const picks = teamPickHeroes(state, side);
  const mine = state.you?.side === side;
  let role = "对手";
  if (state.mode === "ai") role = mine ? "你" : "AI 教练";
  else if (mine) role = state.you?.isHost ? "房主 · 你" : "好友 · 你";
  else role = state.hostSide === side ? "房主" : "好友";
  const slots = Array.from({ length: 5 }, (_, i) => {
    const hero = picks[i];
    if (!hero) return `<div class="pick-slot"><span>${i + 1}P</span></div>`;
    return `<div class="pick-slot is-filled" title="${esc(hero.name)} · ${i + 1}P"><img src="${esc(hero.avatar)}" alt="" loading="lazy" decoding="async" draggable="false"><span class="pick-badge">${i + 1}P</span></div>`;
  }).join("");
  return `<div class="team-board ${side}">
    <div class="team-head"><span class="team-dot"></span><span class="team-name">${sideName(side)}</span><span class="team-role">${esc(role)}</span></div>
    <div class="pick-row">${slots}</div>
  </div>`;
}

function actionLogItemHtml(action, state) {
  const step = state.steps?.[action.turn];
  const heroes = action.heroIds.map((id) => HERO_BY_ID[id]).filter(Boolean);
  let actor = "";
  if (action.actor === "ai") actor = action.source === "fallback" ? "AI · 备用策略" : "AI 教练";
  else if (action.actor === "timeout") actor = "超时自动";
  const comments = (action.comments || [])
    .map((comment, i) => (comment ? `<div class="log-comment"><b>${esc(heroes[i]?.name || "")}</b>：${esc(comment)}</div>` : ""))
    .join("");
  return `<li class="log-item ${action.side}">
    <div class="log-index">${String(action.turn + 1).padStart(2, "0")}</div>
    <div class="log-content">
      <div class="log-top"><span class="log-side">${esc(step?.label || "")}</span>${actor ? `<span class="log-actor">${esc(actor)}</span>` : ""}</div>
      <div class="log-heroes">${heroes.map((h) => `<span class="log-hero"><img src="${esc(h.avatar)}" alt="" loading="lazy" decoding="async"><span>${esc(h.name)}</span></span>`).join("")}</div>
      ${comments}
    </div>
  </li>`;
}

function draftDockHtml(state, step, isMyTurn, aiTurn) {
  if (!isMyTurn) {
    return `<div class="action-dock dock-passive" aria-live="polite">
          <div class="dock-passive-inner">${spinner()}<div><div class="dock-title">${aiTurn ? "AI 教练思考中…" : `等待${sideName(step.side)}队长行动…`}</div><div class="dock-sub">${aiTurn ? "每次选择都会附上一句 6.83 锐评" : "房间约每 1 秒同步，对手行动后自动刷新"}</div></div></div>
    </div>`;
  }
  const selectedHeroes = ui.selected.map((id) => HERO_BY_ID[id]).filter(Boolean);
  const enough = selectedHeroes.length === step.count;
  const sending = ui.moveSending;
  const label = ui.pendingMove ? "重试提交" : step.phase === "ban" ? "确认 Ban" : step.count === 2 ? "确认选择 2 人" : "确认选择";
  const hint = step.phase === "ban" ? "点击下方英雄禁用它" : "点击下方英雄组建阵容";
  return `<div class="action-dock">
    <div class="dock-info">
      <div class="eyebrow">本回合已选 <b>${selectedHeroes.length}</b> / ${step.count}</div>
      <div class="dock-picks">${selectedHeroes.length ? selectedHeroes.map((h) => `<span class="picked-pill">${esc(h.name)}</span>`).join("") : `<span class="dock-hint">${hint}</span>`}</div>
    </div>
    <div class="dock-actions">
      ${selectedHeroes.length ? `<button type="button" class="btn btn-ghost btn-compact" data-action="clear-selection" ${sending ? "disabled" : ""}>清空</button>` : ""}
      <button type="button" class="btn btn-primary btn-compact" data-action="confirm-move" ${!enough || sending || ui.busy ? "disabled" : ""}>
        ${sending ? `${spinner("sm")} 提交中` : `${esc(label)} ${icon("arrow", "icon-xs")}`}
      </button>
    </div>
  </div>`;
}

function screenDraft() {
  const s = game.state;
  const step = s.currentStep;
  const mySide = s.you?.side || game.side;
  const isMyTurn = s.status === "drafting" && step && step.side === mySide;
  const aiTurn = s.mode === "ai" && step && step.side !== mySide;
  const groups = groupedPool(s);
  const outcomes = computeHeroOutcomes(s);
  const selectable = Boolean(isMyTurn) && !ui.moveSending && !ui.busy;
  const poolHtml = groups
    .map((g) => {
      const tiles = g.heroes
        .map(({ hero, outcome }) =>
          heroTileHtml(hero, outcome, {
            interactive: true,
            disabled: !selectable || Boolean(outcome),
            selected: ui.selected.includes(hero.id),
          }),
        )
        .join("");
      return `<div class="pool-group">
        <div class="group-head"><span class="attr-badge attr-${g.attr}">${g.short}</span><span class="group-name">${g.label}</span><span class="group-count">${g.heroes.length} 名</span></div>
        <div class="hero-grid">${tiles}</div>
      </div>`;
    })
    .join("");

  const bans = banSlots(s)
    .map((slot) =>
      slot.hero
        ? `<span class="ban-slot filled ${slot.side}" title="${esc(slot.hero.name)} · ${esc(slot.label)}"><img src="${esc(slot.hero.avatar)}" alt="${esc(slot.hero.name)}已禁用" loading="lazy" decoding="async"></span>`
        : `<span class="ban-slot ${slot.side}" aria-label="${esc(slot.label)}，尚未禁用"><span>${esc(slot.label)}</span></span>`,
    )
    .join("");

  const timerHtml = s.turnDeadline
    ? `<div class="turn-timer" data-countdown-deadline="${s.turnDeadline}"><span class="timer-label">${isMyTurn ? "你的回合" : "本回合"}</span><span class="timer-value">--:--</span></div>`
    : `<span class="soft-chip">${aiTurn ? "AI 思考不限时" : "不限时"}</span>`;

  let title = "";
  let sub = "";
  if (isMyTurn) {
    title = `轮到你 · ${step.label}`;
    sub = step.phase === "ban" ? "从下方选择 1 名英雄禁用" : step.count === 2 ? "连选 2 人：先点两位英雄，再一并确认" : "从下方选择 1 名英雄";
  } else if (aiTurn) {
    title = "AI 教练正在思考…";
    sub = `${step.label} · 每次选择都会附上一句 6.83 锐评`;
  } else {
    title = `等待${sideName(step.side)}队长 · ${step.label}`;
      sub = "房间约每 1 秒同步，对手行动后会自动刷新";
  }
  const bannerClass = isMyTurn ? "is-you" : aiTurn ? "is-ai" : "is-waiting";
  const logHtml = s.actions.length
    ? `<details class="panel bp-log">
        <summary class="log-summary"><span class="rules-title">BP 记录</span><span class="log-meta">${s.actions.length} / ${s.totalTurns} 回合</span>${icon("chevron", "chev")}</summary>
        <ol class="log-list">${s.actions.map((action) => actionLogItemHtml(action, s)).join("")}</ol>
      </details>`
    : "";

  return `<div class="screen draft-screen">
    ${topbarHtml({
      title: s.mode === "ai" ? "人机对战" : `好友房 · ${s.code}`,
      sub: s.mode === "ai" ? `你是${sideName(mySide)} · ${modeLabel(s)}` : `你是${sideName(mySide)} · 约每 1 秒同步`,
      backAction: "leave-to-home",
      right: `<span class="top-chip">${esc(timingLabel(s).replace("秒/回合", "s"))}</span>`,
    })}
    <section class="panel match-panel">
      <div class="match-topline">
        <span class="round-chip">ROUND <b>${String(Math.min(s.turnIndex + 1, s.totalTurns)).padStart(2, "0")}</b> / ${s.totalTurns}</span>
        <span>4 BAN · 10 PICK</span>
      </div>
      <div class="ban-row">
        <span class="ban-cap">BAN</span>
        <div class="ban-slots">${bans}</div>
      </div>
      <div class="teams-grid">${teamBoardHtml(s, "radiant")}${teamBoardHtml(s, "dire")}</div>
    </section>
    <div class="turn-banner ${bannerClass} ${step.side}">
      <div class="turn-main">
        <span class="turn-phase">${step.phase === "ban" ? "BAN" : "PICK"}</span>
        <div class="turn-copy"><div class="turn-title">${esc(title)}</div><div class="turn-sub">${esc(sub)}</div></div>
      </div>
      <div class="turn-aside">${isMyTurn ? timerHtml : timerHtml}</div>
    </div>
    <div class="pool-top"><h2 class="section-title">英雄池</h2><span class="pool-meta">28 人 · 点击选择 · 已锁定英雄不可再选</span></div>
    <section class="pool-section" aria-label="英雄池">${poolHtml}</section>
    ${logHtml}
    <p class="micro-copy draft-footnote">返回首页不会退出对局，可在首页继续 · 6.83d 英雄库</p>
    ${draftDockHtml(s, step, isMyTurn, aiTurn)}
  </div>`;
}

// ─────────────────────────────────────────────────────────────────────────────
// Report pieces
// ─────────────────────────────────────────────────────────────────────────────

function winrateVerdictHtml(review) {
  const r = review.winrate.radiant;
  const d = review.winrate.dire;
  const radiantMid = (r.min + r.max) / 2;
  return `<section class="panel verdict-panel">
    <div class="verdict-head"><span class="eyebrow">AI 胜率预测</span><span class="favored-chip">${esc(favoredLabel(review))}</span></div>
    <div class="winrate-row">
      <div class="win-side radiant"><span class="win-label">近卫${game.side === "radiant" ? ' <i class="you-tag">你</i>' : ""}</span><div class="win-range">${r.min}%–${r.max}%</div></div>
      <div class="vs-medallion">VS</div>
      <div class="win-side dire"><span class="win-label">天灾${game.side === "dire" ? ' <i class="you-tag">你</i>' : ""}</span><div class="win-range">${d.min}%–${d.max}%</div></div>
    </div>
    <div class="winrate-track" aria-hidden="true"><div class="track-radiant" style="width:${radiantMid}%"></div><div class="track-dire" style="width:${100 - radiantMid}%"></div></div>
    <div class="verdict-foot"><span>模型基于双方完整 BP 的胜率预估</span><span>仅供参考</span></div>
  </section>`;
}

function coachQuoteHtml(review) {
  return `<div class="coach-quote"><div class="quote-label">${icon("sparkles", "icon-xs")} 教练结语</div><blockquote class="quote-text">“${esc(review.summary)}”</blockquote></div>`;
}

function scoreCardHtml(side, card) {
  return `<div class="score-card ${side}">
    <div class="score-card-head">
      <div><div class="score-side">${sideName(side)}</div><span class="score-side-en">${SIDE_EN[side]}</span></div>
      <div><div class="score-total">${card.total}<small>/50</small></div><span class="score-total-label">综合评分</span></div>
    </div>
    ${DIMENSIONS.map((dim) => `<div class="score-row">
      <div class="score-row-top"><span class="score-row-label">${esc(dim.label)}</span><span class="score-row-value">${Number(card[dim.key])}<small>/10</small></span></div>
      <div class="score-bar"><div class="score-fill" style="width:${Math.max(0, Math.min(10, Number(card[dim.key]) || 0)) * 10}%"></div></div>
    </div>`).join("")}
  </div>`;
}

function factorsHtml(review) {
  return `<ol class="factor-list">${review.keyFactors.map((factor, i) => `<li class="factor-item"><span class="factor-num">${i + 1}</span><p>${esc(factor)}</p></li>`).join("")}</ol>`;
}

function reportLineupsHtml(state) {
  return `<section class="report-section">
    <div class="section-heading"><h2>终局阵容</h2><span>按 Pick 顺序 · 5 v 5</span></div>
    <div class="lineup-report panel">
      ${["radiant", "dire"].map((side) => {
        const picks = teamPickHeroes(state, side);
        return `<div class="lineup-report-row ${side}">
          <div class="lineup-report-label"><span>${sideName(side)}${state.you?.side === side || game.side === side ? ' <i class="you-tag">你</i>' : ""}</span><small>${SIDE_EN[side]}</small></div>
          <div class="lineup-report-picks">${picks.map((hero, i) => `<span class="lineup-report-pick" title="${esc(hero.name)}"><img src="${esc(hero.avatar)}" alt="" loading="lazy" decoding="async"><b>${i + 1}P</b>${esc(hero.name)}</span>`).join("")}</div>
        </div>`;
      }).join("")}
    </div>
  </section>`;
}

function reportTimelineHtml(state) {
  const items = state.actions.map((action) => {
    const step = state.steps?.[action.turn];
    const heroes = action.heroIds.map((id) => HERO_BY_ID[id]).filter(Boolean);
    let actor = "玩家";
    let actorClass = "";
    if (action.actor === "ai") {
      actor = action.source === "fallback" ? "AI · 备用策略" : "AI 教练";
      actorClass = " is-ai";
    } else if (action.actor === "timeout") {
      actor = "超时自动";
      actorClass = " is-timeout";
    }
    const comments = (action.comments || [])
      .map((comment, i) => (comment ? `<div class="timeline-comment"><b>${esc(heroes[i]?.name || "")}</b>：${esc(comment)}</div>` : ""))
      .join("");
    return `<li class="timeline-item ${action.side}">
      <div class="timeline-marker">${String(action.turn + 1).padStart(2, "0")}</div>
      <div class="timeline-body">
        <div class="timeline-head"><span class="timeline-label">${esc(step?.label || "")}</span><span class="actor-chip${actorClass}">${esc(actor)}</span></div>
        <div class="timeline-heroes">${heroes.map((hero) => `<span class="timeline-hero"><img src="${esc(hero.avatar)}" alt="" loading="lazy" decoding="async">${esc(hero.name)}</span>`).join("")}</div>
        ${comments ? `<div class="timeline-comments">${comments}</div>` : ""}
      </div>
    </li>`;
  });
  return `<section class="report-section">
    <div class="section-heading"><h2>完整 Ban / Pick 过程</h2><span>${state.actions.length} 个决策回合 · 14 次锁定</span></div>
    <ol class="timeline-list">${items.join("")}</ol>
  </section>`;
}

function reportPoolHtml(state) {
  const groups = groupedPool(state);
  return `<section class="report-section">
    <div class="section-heading"><h2>初始英雄池</h2><span>28 名 · 完全随机</span></div>
    <div class="panel report-pool-panel">
      ${groups.map((g) => `<div class="pool-group">
        <div class="group-head"><span class="attr-badge attr-${g.attr}">${g.short}</span><span class="group-name">${g.label}</span><span class="group-count">${g.heroes.length} 名</span></div>
        <div class="hero-grid">${g.heroes.map(({ hero, outcome }) => heroTileHtml(hero, outcome, { interactive: false })).join("")}</div>
      </div>`).join("")}
    </div>
  </section>`;
}

function reportEndActionsHtml() {
  return `<div class="report-end-actions">
    <button type="button" class="btn btn-ghost btn-small" data-action="play-again">${icon("refresh", "icon-xs")} 再来一局</button>
    <button type="button" class="btn btn-ghost btn-small" data-action="home-from-report">${icon("home", "icon-xs")} 返回首页</button>
  </div>`;
}

const FEEDBACK_STANCE_LABEL = { accepted: "采纳", partially_accepted: "部分采纳", rebutted: "反驳" };

function reportYouBadgeHtml(state) {
  const side = state.you?.side || game.side;
  return `<div class="report-you ${side}"><span class="report-you-kicker">你的阵营</span><strong class="report-you-side">${sideName(side)}<small>${SIDE_EN[side]}</small></strong></div>`;
}

/** Both complete lineups shown above the feedback textarea and inside the feedback dialog. */
function feedbackLineupsHtml(state) {
  return `<div class="feedback-lineups" aria-label="双方阵容">${["radiant", "dire"].map((side) => {
    const picks = teamPickHeroes(state, side);
    const isYou = (state.you?.side || game.side) === side;
    return `<div class="feedback-lineup ${side}">
      <div class="feedback-lineup-head"><span class="feedback-lineup-name">${sideName(side)}<small>${SIDE_EN[side]}</small></span>${isYou ? '<i class="you-tag">你</i>' : ""}</div>
      <div class="feedback-lineup-picks">${picks.map((hero) => `<span class="feedback-lineup-pick"><img src="${esc(hero.avatar)}" alt="" loading="lazy" decoding="async"><span>${esc(hero.name)}</span></span>`).join("")}</div>
    </div>`;
  }).join("")}</div>`;
}

function feedbackResponseHtml(review) {
  const fb = review?.feedbackResponse;
  if (!fb || !Array.isArray(fb.items) || !fb.items.length) return "";
  const round = review.round ? `第 ${review.round} 轮反馈复盘` : "根据反馈重新分析";
  return `<section class="report-section feedback-response-section">
    <div class="section-heading"><h2>AI 对反馈的回应</h2><span>${round}</span></div>
    <div class="panel feedback-response-panel">
      <div class="feedback-response-summary">${icon("sparkles", "icon-xs")}<p>${esc(fb.summary || "已根据你的反馈重新评估。")}</p></div>
      <div class="feedback-response-list">${fb.items.map((item) => `<div class="feedback-response-item is-${esc(item.stance)}">
        <div class="feedback-response-top"><span class="feedback-stance">${esc(FEEDBACK_STANCE_LABEL[item.stance] || item.stance)}</span><p class="feedback-point">${esc(item.point)}</p></div>
        <p class="feedback-reply">${esc(item.reply)}</p>
      </div>`).join("")}</div>
    </div>
  </section>`;
}

function feedbackCtaHtml(state) {
  const active = state.feedback;
  if (active && active.status === "collecting") {
    const mine = feedbackStatusFor(state, game.side);
    const other = feedbackStatusFor(state, opponentSide(game.side));
    if (game.mode === "friend" && mine === "waiting") {
      return `<section class="feedback-cta panel feedback-collecting">
        <div class="eyebrow">FEEDBACK · ROUND ${active.round}</div>
        <h3 class="feedback-cta-title">${other === "skipped" ? "轮到你反馈了" : "对方不服，你怎么看？"}</h3>
        <p class="feedback-cta-copy">${other === "submitted" ? "对方已经提交了反馈。你也可以写下自己的理由，或跳过让 AI 只按对方的意见重新分析。" : "对方已经选择跳过；提交你的意见后，AI 会按它重新分析。"}</p>
        <div class="feedback-cta-actions">
          <button type="button" class="btn btn-primary btn-small" data-action="open-feedback-modal">${icon("sparkles", "icon-xs")} 写下我的反馈</button>
          <button type="button" class="btn btn-ghost btn-small" data-action="feedback-skip">跳过，不补充</button>
        </div>
      </section>`;
    }
    if (game.mode === "friend") {
      return `<section class="feedback-cta panel feedback-waiting">
        <div class="eyebrow">WAITING FOR THE OTHER CAPTAIN</div>
        <h3 class="feedback-cta-title">你已${mine === "submitted" ? "提交反馈" : "选择跳过"}，等对方回应…</h3>
        <p class="feedback-cta-copy">双方都提交或跳过后，AI 才会合并两边的意见重新分析；对方作答前不会先调用 AI。</p>
        <div class="thinking-dots" aria-hidden="true"><span></span><span></span><span></span></div>
      </section>`;
    }
  }
  const remaining = feedbackRemaining(state);
  if (remaining <= 0) {
    return `<section class="feedback-cta panel feedback-done"><p>本局的 ${FEEDBACK_MAX_ROUNDS} 次反馈重评已经用完，AI 的结论就到这里。</p></section>`;
  }
  return `<section class="feedback-cta panel">
    <div class="eyebrow">NOT CONVINCED?</div>
    <h3 class="feedback-cta-title">不服？说出来。</h3>
    <p class="feedback-cta-copy">AI 没真正打过 Dota，你的观察可能补上它想不到的细节。写下哪里不对，它会重新分析并逐条回应；有理有据的意见会倾向采纳。</p>
    <button type="button" class="btn btn-primary btn-block feedback-open-btn" data-action="open-feedback-modal">${icon("sparkles")} 不服！我要反馈！</button>
    <p class="feedback-cta-note">每局最多反馈 ${FEEDBACK_MAX_ROUNDS} 次 · 还可反馈 ${remaining} 次</p>
  </section>`;
}

function reviewLoadingHtml(state) {
  const refeedback = Boolean(state.feedback);
  return `<section class="panel review-loading">
    <div class="coach-orb"><span class="coach-ring"></span>${icon("sparkles", "icon-lg")}</div>
    <div class="eyebrow">${refeedback ? "AI COACH IS RECHECKING" : "AI COACH IS THINKING"}</div>
    <h2 class="loading-title">${refeedback ? "AI 教练正在回应反馈…" : "AI 教练正在复盘…"}</h2>
    <p class="loading-copy">${refeedback ? "正在逐条核对玩家的意见与 BP 事实，重新评估评分、胜率与胜负手，通常需要 10–30 秒。" : "正在拆解双方阵容、对线、团战与 BP 克制，通常需要 10–30 秒。"}</p>
    <div class="thinking-dots" aria-hidden="true"><span></span><span></span><span></span></div>
    ${state.reviewStatus === "pending" ? `<button type="button" class="text-btn loading-retry" data-action="retry-review">卡住了？点此重新请求复盘</button>` : ""}
  </section>`;
}

function reviewErrorHtml(state) {
  const message = ui.reviewNotice || state.reviewError || "请稍后重试";
  const refeedback = Boolean(state.feedback);
  return `<section class="panel review-error">
    <div class="error-orb">${icon("alert", "icon-lg")}</div>
    <div class="eyebrow">${refeedback ? "FEEDBACK RECHECK PAUSED" : "REVIEW PAUSED"}</div>
    <h2 class="loading-title">${refeedback ? "AI 回应反馈时暂时卡住了" : "AI 复盘暂时没能完成"}</h2>
    <p class="loading-copy">${esc(message)}</p>
    <button type="button" class="btn btn-primary btn-small" data-action="retry-review">${icon("refresh", "icon-xs")} ${refeedback ? "重新回应反馈" : "重新生成复盘"}</button>
    ${billingIsPaid() ? `<button type="button" class="text-btn" data-action="open-redeem">兑换次数</button>` : ""}
  </section>`;
}

function screenReport() {
  const s = game.state;
  const feedbackProcessing = s.feedback?.status === "complete";
  const review = s.reviewStatus === "ready" && s.review && !feedbackProcessing ? s.review : null;
  const head = `<div class="report-head">
    <div class="eyebrow">AI COACH · FINAL REPORT</div>
    <h1 class="report-title">这一局，<span class="gold-text">赢在哪？</span></h1>
    <p class="report-copy">${esc(modeLabel(s))} · ${esc(timingLabel(s))}${s.code ? ` · 房间 ${esc(s.code)}` : ""}${s.finishedAt ? ` · ${esc(formatDateTime(s.finishedAt))}` : ""}</p>
    ${reportYouBadgeHtml(s)}
  </div>`;

  const reviewBusy = s.reviewStatus === "pending" || s.reviewStatus === "idle" || net.reviewInFlight || net.feedbackInFlight || feedbackProcessing;
  const reviewHtml = review
    ? `${winrateVerdictHtml(review)}${coachQuoteHtml(review)}${feedbackResponseHtml(review)}
       <section class="report-section">
         <div class="section-heading"><h2>五维评分</h2><span>每项 10 分 · 满分 50</span></div>
         <div class="score-grid">${scoreCardHtml("radiant", review.scores.radiant)}${scoreCardHtml("dire", review.scores.dire)}</div>
       </section>
       <section class="report-section">
         <div class="section-heading"><h2>核心胜负手</h2><span>AI 教练划重点</span></div>
         <div class="panel factor-panel">${factorsHtml(review)}</div>
       </section>
       ${feedbackCtaHtml(s)}`
    : s.reviewStatus === "error"
      ? reviewErrorHtml(s)
      : ui.reviewNotice
        ? reviewErrorHtml(s)
        : reviewBusy
          ? reviewLoadingHtml(s)
          : reviewLoadingHtml(s);

  const dock = review
    ? `<div class="report-dock">
        <button type="button" class="btn btn-primary report-copy-btn" data-action="copy-report">${icon("copy")} 复制微信纯文本战报</button>
        <button type="button" class="btn btn-ghost report-card-btn" data-action="make-card" ${ui.cardBusy ? "disabled" : ""} aria-label="生成战报卡片图片，长按保存">${ui.cardBusy ? `${spinner("sm")} 绘制中…` : `${icon("image")} 生成战报卡片`}</button>
      </div>`
    : "";

  return `<div class="screen report-screen">
    ${topbarHtml({ title: "终局复盘", sub: `BP 已结束 · ${modeLabel(s)}`, backAction: "home-from-report", right: '<span class="top-chip">AI REVIEW</span>' })}
    ${head}
    ${reviewHtml}
    ${reportLineupsHtml(s)}
    ${reportTimelineHtml(s)}
    ${reportPoolHtml(s)}
    ${reportEndActionsHtml(s)}
    ${dock}
  </div>`;
}

function templateForScreen() {
  switch (ui.screen) {
    case "home": return screenHome();
    case "ai-setup": return screenAiSetup();
    case "room-menu": return screenRoomMenu();
    case "lobby": return screenLobby();
    case "draft": return screenDraft();
    case "report": return screenReport();
    case "boot":
    default: return screenBoot();
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Rendering, countdown, heartbeat
// ─────────────────────────────────────────────────────────────────────────────

function render({ preserveScroll = false } = {}) {
  if (!APP) return;
  const y = preserveScroll ? window.scrollY : 0;
  try {
    APP.innerHTML = templateForScreen();
  } catch (error) {
    console.error("[render] template failed", error);
    APP.innerHTML = `<div class="screen"><div class="panel fatal-panel"><h2>页面暂时没能渲染</h2><p>请刷新页面后重试。</p><button type="button" class="btn btn-primary btn-block" data-action="reload-app">刷新页面</button></div></div>`;
  }
  renderModal();
  refreshCountdown();
  // Scroll immediately (so automated/fast taps cannot race the screen swap) and again after layout.
  window.scrollTo(0, preserveScroll ? y : 0);
  window.requestAnimationFrame(() => window.scrollTo(0, preserveScroll ? y : 0));
}

function renderPreserve() {
  render({ preserveScroll: true });
}

function fmtRemain(ms) {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

function refreshCountdown() {
  const nodes = document.querySelectorAll("[data-countdown-deadline]");
  if (!nodes.length) return;
  const serverNow = Date.now() + game.clockOffset;
  for (const el of nodes) {
    const deadline = Number(el.getAttribute("data-countdown-deadline"));
    const remain = deadline - serverNow;
    const value = el.querySelector(".timer-value");
    if (value) value.textContent = fmtRemain(remain);
    el.classList.toggle("is-urgent", remain > 0 && remain <= 10000);
    el.classList.toggle("is-expired", remain <= 0);
  }
}

function screenForState(state) {
  if (!state) return "home";
  if (state.mode === "friend") {
    if (state.status === "waiting" || state.status === "ready") return "lobby";
    if (state.status === "drafting") return "draft";
    return "report";
  }
  return state.status === "finished" ? "report" : "draft";
}

function heartbeat() {
  refreshCountdown();
  if (document.hidden || !game.state) return;
  const state = game.state;
  const now = Date.now();

  if (game.mode === "friend") {
    const wanted =
      ui.screen === "lobby" ||
      ui.screen === "draft" ||
      ui.screen === "report";
    if (wanted && !net.pollInFlight && now - net.lastPollAt >= ROOM_POLL_MS) {
      net.pollInFlight = true;
      net.lastPollAt = now;
      pollRoomState().finally(() => { net.pollInFlight = false; });
    }
  }

  if (game.mode === "ai") {
    if (ui.screen === "draft" && state.status === "drafting") {
      const step = state.currentStep;
      if (step && step.side !== game.side) {
        if (!net.aiInFlight && now >= net.lastAiAttempt) triggerAiTurn();
      } else if (step && state.timed && state.turnDeadline && now + game.clockOffset >= state.turnDeadline + 200) {
        if (!net.refreshInFlight && net.deadlineHandled !== state.turnDeadline) {
          net.deadlineHandled = state.turnDeadline;
          refreshAiState({ silent: false });
        }
      }
    } else if (ui.screen === "report" && state.reviewStatus === "pending") {
      if (!net.reviewInFlight && !net.pollInFlight && now - net.lastPollAt >= ROOM_POLL_MS) {
        net.pollInFlight = true;
        net.lastPollAt = now;
        refreshAiState({ silent: true }).finally(() => { net.pollInFlight = false; });
      }
    }
  }

  if (
    ui.screen === "report" &&
    state.status === "finished" &&
    state.reviewStatus === "idle" &&
    !net.reviewBlocked &&
    !net.reviewInFlight &&
    !net.feedbackInFlight &&
    now >= net.lastReviewAttempt
  ) {
    // The initial review starts automatically as soon as the last Pick is locked (no pre-review dialog).
    let canAutoRequest = true;
    if (billingIsPaid() && game.mode === "friend" && !game.isHost) {
      const price = ui.billing.pricing?.roomReview ?? 1;
      canAutoRequest = (ui.billing.credits ?? 0) >= price;
    }
    if (canAutoRequest) triggerReview();
  }

  if (
    ui.screen === "report" &&
    state.status === "finished" &&
    state.reviewStatus === "ready" &&
    state.feedback?.status === "complete" &&
    !net.reviewInFlight &&
    !net.feedbackInFlight &&
    !net.reviewBlocked &&
    now >= net.lastReviewAttempt
  ) {
    // Fallback if a completed feedback round's re-review request was interrupted.
    triggerReview();
  }

  if (
    ui.screen === "report" &&
    state.status === "finished" &&
    state.reviewStatus === "ready" &&
    state.review &&
    state.feedback?.status === "collecting" &&
    game.mode === "friend" &&
    feedbackStatusFor(state, game.side) === "waiting" &&
    !ui.modal &&
    !net.feedbackInFlight &&
    !net.reviewInFlight
  ) {
    // The other captain is collecting feedback: prompt this captain once for their view/skip.
    const key = `feedback:${game.id}:${state.feedback.round}:${state.finishedAt || ""}`;
    if (ui.feedbackPromptedKey !== key) {
      ui.feedbackPromptedKey = key;
      ui.feedbackDraft = "";
      ui.feedbackError = "";
      ui.modal = { type: "feedback" };
      renderModal();
    }
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Server state application / network operations
// ─────────────────────────────────────────────────────────────────────────────

function adoptGame({ mode, state, token, serverNow }) {
  generation += 1;
  resetNet();
  game = {
    mode,
    state,
    id: state.id,
    token,
    roomCode: mode === "friend" ? state.code : null,
    side: state.you?.side || null,
    isHost: Boolean(state.you?.isHost),
    clockOffset: Number.isFinite(serverNow) ? serverNow - Date.now() : 0,
  };
  ui.selected = [];
  ui.pendingMove = null;
  ui.moveSending = false;
  ui.busy = null;
  ui.cardBusy = false;
  ui.reviewNotice = "";
  ui.feedbackPromptedKey = null;
  ui.feedbackDraft = "";
  ui.feedbackError = "";
  ui.modal = null;
  if (mode === "ai") {
    saveAiSession({ gameId: state.id, token, side: state.you?.side || null });
    clearRoomUrl();
  } else {
    saveRoomSession(state.code, { token, side: state.you?.side || null, isHost: Boolean(state.you?.isHost), timed: state.timed });
    setRoomUrl(state.code);
  }
  ui.screen = screenForState(state);
  render({ preserveScroll: false });
  heartbeat();
}

function applyPayload(payload, { preserveScroll = true } = {}) {
  if (!payload?.state || !game.mode) return false;
  if (Number.isFinite(payload.serverNow)) game.clockOffset = payload.serverNow - Date.now();
  const prev = game.state;
  const next = payload.state;
  game.state = next;
  if (next.you) {
    game.side = next.you.side;
    game.isHost = Boolean(next.you.isHost);
  }
  if (prev && next.turnIndex !== prev.turnIndex) {
    ui.selected = [];
    ui.pendingMove = null;
  }
  if (next.reviewStatus === "ready") ui.reviewNotice = "";
  const myFeedbackStatus = feedbackStatusFor(next, game.side);
  if (
    ui.modal?.type === "feedback" &&
    (next.status !== "finished" ||
      next.reviewStatus !== "ready" ||
      !next.review ||
      !next.feedback ||
      next.feedback.status !== "collecting" ||
      myFeedbackStatus !== "waiting")
  ) {
    // The review is being regenerated, finished, or this captain already answered this round.
    ui.modal = null;
  }

  const versionChanged = !prev || prev.version !== next.version;
  if (versionChanged) {
    if (game.mode === "friend" && next.code) {
      saveRoomSession(next.code, {
        token: game.token,
        side: game.side,
        isHost: game.isHost,
        timed: next.timed,
      });
    }
    if (game.mode === "ai") {
      saveAiSession({ gameId: next.id, token: game.token, side: game.side });
    }
  }

  const stateChanged =
    !prev ||
    versionChanged ||
    prev.status !== next.status ||
    prev.reviewStatus !== next.reviewStatus ||
    prev.feedback?.status !== next.feedback?.status ||
    prev.feedback?.round !== next.feedback?.round ||
    prev.feedback?.responses?.radiant !== next.feedback?.responses?.radiant ||
    prev.feedback?.responses?.dire !== next.feedback?.responses?.dire ||
    (prev.review?.generatedAt || 0) !== (next.review?.generatedAt || 0);
  const nextScreen = screenForState(next);
  if (nextScreen !== ui.screen) {
    ui.screen = nextScreen;
    ui.busy = null;
    render({ preserveScroll: false });
    return true;
  }
  if (stateChanged) {
    const keepFeedbackModal =
      ui.modal?.type === "feedback" &&
      next.reviewStatus === "ready" &&
      next.review &&
      next.feedback?.status === "collecting" &&
      myFeedbackStatus === "waiting";
    if (keepFeedbackModal) {
      // The other captain just started/skipped feedback while this player is typing: keep the
      // textarea, focus and caret untouched, and only refresh the hint.
      updateFeedbackModalHint(next);
      return true;
    }
    if (preserveScroll) renderPreserve();
    else render({ preserveScroll: false });
  }
  return stateChanged;
}

function handleLostGame(message) {
  const mode = game.mode;
  if (mode === "friend" && game.roomCode) clearRoomSession(game.roomCode);
  else if (mode === "ai") clearAiSession();
  generation += 1;
  resetNet();
  game = emptyGame();
  ui.selected = [];
  ui.pendingMove = null;
  ui.busy = null;
  ui.moveSending = false;
  ui.cardBusy = false;
  ui.reviewNotice = "";
  ui.feedbackPromptedKey = null;
  ui.feedbackDraft = "";
  ui.feedbackError = "";
  ui.modal = null;
  ui.screen = "home";
  clearRoomUrl();
  render({ preserveScroll: false });
  if (message) showToast(message, "error");
}

async function pollRoomState() {
  if (!game.roomCode || !game.token) return;
  const gen = generation;
  const code = game.roomCode;
  try {
    const payload = await apiRequest(`/api/room?code=${encodeURIComponent(code)}`, {
      method: "GET",
      playerToken: game.token,
      timeoutMs: 12000,
    });
    if (gen !== generation || game.roomCode !== code) return;
    applyPayload(payload, { preserveScroll: true });
  } catch (error) {
    if (gen !== generation) return;
    if (error.code === "ROOM_NOT_FOUND" || error.code === "NOT_IN_ROOM" || error.status === 404 || error.status === 403) {
      handleLostGame("房间已过期或不存在");
    } else if (error.code === "NETWORK" || error.code === "TIMEOUT") {
      showToastOnce("room-poll-net", "房间同步有些延迟，正在重试…", "info", 2200);
    } else {
      showToastOnce("room-poll-err", error.message || "房间同步失败，请稍后重试", "error");
    }
  }
}

async function refreshAiState({ silent = false } = {}) {
  if (!game.id || !game.token || net.refreshInFlight) return;
  const gen = generation;
  const id = game.id;
  net.refreshInFlight = true;
  try {
    const payload = await apiRequest(`/api/bp?gameId=${encodeURIComponent(id)}`, {
      method: "GET",
      playerToken: game.token,
      timeoutMs: 12000,
    });
    if (gen !== generation || game.id !== id) return;
    applyPayload(payload, { preserveScroll: true });
  } catch (error) {
    if (gen !== generation) return;
    if (error.code === "GAME_NOT_FOUND" || error.status === 404 || error.status === 403) {
      handleLostGame("对局已过期或不存在");
    } else if (!silent) {
      showToastOnce("ai-refresh-net", "与服务器的同步暂时中断，正在重试…", "error");
    }
  } finally {
    if (gen === generation) net.refreshInFlight = false;
  }
}

async function triggerAiTurn() {
  if (net.aiInFlight || !game.state || game.mode !== "ai") return;
  if (ui.screen !== "draft" || game.state.status !== "drafting") return;
  const step = game.state.currentStep;
  if (!step || step.side === game.side) return;
  const gen = generation;
  net.aiInFlight = true;
  net.lastAiAttempt = Date.now();
  try {
    const payload = await apiRequest("/api/bp", {
      method: "POST",
      body: { action: "ai", gameId: game.id },
      playerToken: game.token,
      timeoutMs: 50000,
    });
    if (gen !== generation) return;
    net.lastAiAttempt = 0;
    applyPayload(payload, { preserveScroll: true });
  } catch (error) {
    if (gen !== generation) return;
    console.warn("[ai] turn request failed", error);
    if (error.code === "PAYMENT_REQUIRED") {
      handlePaymentRequired(error);
    } else if (error.code === "GAME_NOT_FOUND" || error.status === 404 || error.status === 403) {
      handleLostGame("对局已过期或不存在");
    } else {
      showToastOnce("ai-turn-error", "AI 教练连接不稳定，正在重试…", "error", 3200);
      net.lastAiAttempt = Date.now() + 2500;
      void refreshAiState({ silent: true });
    }
  } finally {
    if (gen === generation) net.aiInFlight = false;
  }
}

async function triggerReview() {
  if (net.reviewInFlight || !game.state || game.state.status !== "finished") return;
  const gen = generation;
  net.reviewInFlight = true;
  net.lastReviewAttempt = Date.now();
  try {
    const reviewBody = game.mode === "ai"
      ? { action: "review", gameId: game.id }
      : { action: "review", code: game.roomCode };
    const payload = game.mode === "ai"
      ? await apiRequest("/api/bp", {
          method: "POST",
          body: reviewBody,
          playerToken: game.token,
          timeoutMs: 60000,
        })
      : await apiRequest("/api/room", {
          method: "POST",
          body: reviewBody,
          playerToken: game.token,
          timeoutMs: 60000,
        });
    if (gen !== generation) return;
    net.reviewNetworkRetries = 0;
    if (payload.state.reviewStatus === "error") {
      ui.reviewNotice = "";
    }
    applyPayload(payload, { preserveScroll: true });
    if (payload.state.reviewStatus === "ready") void refreshBillingQuiet();
  } catch (error) {
    if (gen !== generation) return;
    console.warn("[review] request failed", error);
    if (error.code === "PAYMENT_REQUIRED") {
      net.reviewBlocked = true;
      ui.reviewNotice = error.message || "免费额度已用完，请兑换卡密后继续";
      handlePaymentRequired(error);
      renderPreserve();
    } else if (error.code === "GAME_NOT_FOUND" || error.code === "ROOM_NOT_FOUND" || error.status === 404 || error.status === 403) {
      handleLostGame("对局或房间已过期");
    } else if (error.code === "NETWORK" || error.code === "TIMEOUT" || error.status === 408 || error.status === 0) {
      net.reviewBlocked = true;
      ui.reviewNotice = "AI 复盘请求没有成功，请检查网络后重试";
      renderPreserve();
      if (game.mode === "ai") void refreshAiState({ silent: true });
    } else {
      net.reviewBlocked = true;
      ui.reviewNotice = error.message || "AI 复盘请求失败，请重试";
      if (error.payload?.state) applyPayload(error.payload, { preserveScroll: true });
      else renderPreserve();
    }
  } finally {
    if (gen === generation) net.reviewInFlight = false;
  }
}

function handlePaymentRequired(error) {
  const billing = error.payload?.billing || {};
  ui.billing = {
    ...ui.billing,
    mode: "paid",
    credits: Number.isFinite(billing.credits) ? billing.credits : ui.billing.credits ?? 0,
    pricing: billing.pricing || ui.billing.pricing || null,
  };
  ui.redeemError = "";
  ui.redeemInput = "";
  ui.modal = { type: "redeem" };
  renderModal();
}

// ─────────────────────────────────────────────────────────────────────────────
// Game actions
// ─────────────────────────────────────────────────────────────────────────────

function setRoomUrl(code) {
  try {
    const url = new URL(window.location.href);
    url.search = "";
    url.hash = "";
    url.searchParams.set("room", code);
    window.history.replaceState(null, "", url.toString());
  } catch { /* ignore */ }
}

function clearRoomUrl() {
  try {
    const url = new URL(window.location.href);
    url.search = "";
    url.hash = "";
    window.history.replaceState(null, "", url.pathname + url.hash);
  } catch { /* ignore */ }
}

function normalizeJoinInput(value) {
  return String(value ?? "").toUpperCase().replace(/[^ABCDEFGHJKMNPQRSTUVWXYZ23456789]/g, "").slice(0, 6);
}

function inviteUrl(code) {
  try {
    const url = new URL(window.location.href);
    url.search = "";
    url.hash = "";
    url.searchParams.set("room", code);
    return url.toString();
  } catch {
    return `${window.location.origin}/?room=${encodeURIComponent(code)}`;
  }
}

async function startAiGame() {
  if (ui.busy) return;
  ui.busy = "start-ai";
  renderPreserve();
  try {
    const payload = await apiRequest("/api/bp", {
      method: "POST",
      body: { action: "start", playerSide: ui.aiSide, timed: ui.aiTimed },
      timeoutMs: 20000,
    });
    adoptGame({ mode: "ai", state: payload.state, token: payload.playerToken, serverNow: payload.serverNow });
    void refreshBillingQuiet();
  } catch (error) {
    ui.busy = null;
    if (error.code === "PAYMENT_REQUIRED" || error.code === "DEVICE_SESSION_REQUIRED") {
      if (error.code === "PAYMENT_REQUIRED") handlePaymentRequired(error);
      else { showToast(error.message || "设备会话已失效，请刷新页面", "error"); }
    } else {
      showToast(error.message || "开局失败，请稍后重试", "error");
    }
    renderPreserve();
  }
}

async function createRoom() {
  if (ui.busy) return;
  ui.busy = "create-room";
  renderPreserve();
  try {
    const payload = await apiRequest("/api/room", {
      method: "POST",
      body: { action: "create", side: ui.roomSide, timed: ui.roomTimed },
      timeoutMs: 16000,
    });
    adoptGame({ mode: "friend", state: payload.state, token: payload.playerToken, serverNow: payload.serverNow });
  } catch (error) {
    ui.busy = null;
    if (error.code === "PAYMENT_REQUIRED") handlePaymentRequired(error);
    else showToast(error.message || "创建房间失败，请稍后重试", "error");
    renderPreserve();
  }
}

async function joinRoomByCode(codeInput) {
  const code = normalizeJoinInput(codeInput);
  ui.joinCode = code;
  if (code.length !== 6) {
    showToast("请输入完整的 6 位房间号", "error");
    return;
  }
  if (ui.busy) return;
  ui.busy = "join-room";
  renderPreserve();
  const saved = getRoomSession(code);
  try {
    const payload = await apiRequest("/api/room", {
      method: "POST",
      body: { action: "join", code },
      playerToken: saved?.token || null,
      timeoutMs: 16000,
    });
    adoptGame({ mode: "friend", state: payload.state, token: payload.playerToken, serverNow: payload.serverNow });
  } catch (error) {
    ui.busy = null;
    if (error.code === "ROOM_FULL") showToast("房间已满或对局已经开始，暂时无法加入", "error");
    else showToast(error.message || "加入房间失败，请稍后重试", "error");
    renderPreserve();
  }
}

async function resumeAi() {
  const saved = loadAiSession();
  if (!saved) {
    showToast("没有可以继续的人机对局", "info");
    return;
  }
  if (ui.busy) return;
  ui.busy = "resume";
  renderPreserve();
  try {
    const payload = await apiRequest(`/api/bp?gameId=${encodeURIComponent(saved.gameId)}`, {
      method: "GET",
      playerToken: saved.token,
      timeoutMs: 14000,
    });
    ui.busy = null;
    adoptGame({ mode: "ai", state: payload.state, token: saved.token, serverNow: payload.serverNow });
  } catch (error) {
    ui.busy = null;
    if (error.code === "GAME_NOT_FOUND" || error.code === "NOT_A_PLAYER" || error.status === 404 || error.status === 403) {
      clearAiSession();
      showToast("上一局已结束或已过期", "error");
      ui.screen = "home";
      render({ preserveScroll: false });
    } else {
      showToast(error.message || "恢复对局失败，请稍后重试", "error");
      renderPreserve();
    }
  }
}

async function resumeLatestRoom() {
  const saved = latestRoomSession();
  if (!saved) {
    showToast("没有可以继续的好友房", "info");
    return;
  }
  if (ui.busy) return;
  ui.busy = "resume";
  renderPreserve();
  try {
    const payload = await apiRequest(`/api/room?code=${encodeURIComponent(saved.code)}`, {
      method: "GET",
      playerToken: saved.token,
      timeoutMs: 14000,
    });
    ui.busy = null;
    adoptGame({ mode: "friend", state: payload.state, token: saved.token, serverNow: payload.serverNow });
  } catch (error) {
    ui.busy = null;
    if (error.code === "ROOM_NOT_FOUND" || error.code === "NOT_IN_ROOM" || error.status === 404 || error.status === 403) {
      clearRoomSession(saved.code);
      showToast("这个房间已过期或不存在", "error");
      ui.screen = "home";
      render({ preserveScroll: false });
    } else {
      showToast(error.message || "恢复房间失败，请稍后重试", "error");
      renderPreserve();
    }
  }
}

async function startRoomDraft() {
  if (ui.busy || game.mode !== "friend" || game.state?.status !== "ready") return;
  ui.busy = "start-room";
  renderPreserve();
  try {
    const payload = await apiRequest("/api/room", {
      method: "POST",
      body: { action: "start", code: game.roomCode },
      playerToken: game.token,
      timeoutMs: 16000,
    });
    ui.busy = null;
    applyPayload(payload, { preserveScroll: true });
  } catch (error) {
    ui.busy = null;
    showToast(error.message || "开始对局失败，请稍后重试", "error");
    renderPreserve();
  }
}

function toggleHero(id) {
  const s = game.state;
  if (!s || s.status !== "drafting" || ui.moveSending || ui.busy) return;
  const step = s.currentStep;
  if (!step || step.side !== game.side) return;
  const outcomes = computeHeroOutcomes(s);
  if (outcomes.has(id)) {
    showToast("这名英雄已经被 Ban / Pick，不能再选", "info", 1800);
    return;
  }
  if (ui.selected.includes(id)) {
    ui.selected = ui.selected.filter((x) => x !== id);
  } else {
    if (ui.selected.length >= step.count) {
      showToast(`本回合需要选 ${step.count} 名英雄，先点一下已选英雄取消`, "info", 2200);
      return;
    }
    ui.selected = [...ui.selected, id];
  }
  ui.pendingMove = null;
  renderPreserve();
}

async function confirmMove() {
  if (net.moveInFlight || ui.moveSending) return;
  const s = game.state;
  if (!s || s.status !== "drafting") return;
  const step = s.currentStep;
  if (!step || step.side !== game.side) return;
  if (ui.selected.length !== step.count) {
    showToast(`本回合需要选 ${step.count} 名英雄`, "info");
    return;
  }
  let pending = ui.pendingMove;
  if (!pending || pending.version !== s.version || pending.heroIds.join(",") !== ui.selected.join(",")) {
    pending = { actionId: newActionId(), version: s.version, heroIds: [...ui.selected] };
    ui.pendingMove = pending;
  }
  const gen = generation;
  net.moveInFlight = true;
  ui.moveSending = true;
  renderPreserve();
  try {
    const payload = game.mode === "ai"
      ? await apiRequest("/api/bp", {
          method: "POST",
          body: { action: "move", gameId: game.id, version: pending.version, actionId: pending.actionId, heroIds: pending.heroIds },
          playerToken: game.token,
          timeoutMs: 20000,
        })
      : await apiRequest("/api/room", {
          method: "POST",
          body: { action: "move", code: game.roomCode, version: pending.version, actionId: pending.actionId, heroIds: pending.heroIds },
          playerToken: game.token,
          timeoutMs: 20000,
        });
    if (gen !== generation) return;
    net.moveInFlight = false;
    ui.moveSending = false;
    ui.selected = [];
    ui.pendingMove = null;
    applyPayload(payload, { preserveScroll: true });
  } catch (error) {
    if (gen !== generation) return;
    net.moveInFlight = false;
    ui.moveSending = false;
    if (gen !== generation) return;
    if (error.payload?.state) {
      ui.selected = [];
      ui.pendingMove = null;
      applyPayload(error.payload, { preserveScroll: true });
      if (error.code !== "STALE_STATE") showToast(error.message || "对局状态已变化，已为你同步", "error");
    } else if (error.code === "NETWORK" || error.code === "TIMEOUT" || error.status === 408 || error.status === 0) {
      showToast("提交结果还没确认，再点一次“重试提交”即可安全重试", "error", 3600);
      renderPreserve();
    } else {
      ui.selected = [];
      ui.pendingMove = null;
      showToast(error.message || "提交失败，请稍后重试", "error");
      renderPreserve();
      if (game.mode === "ai") void refreshAiState({ silent: true });
    }
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Copy / card / redeem / navigation actions
// ─────────────────────────────────────────────────────────────────────────────

async function copyReportAction() {
  const s = game.state;
  if (!s?.review) return;
  const text = buildReportText(s);
  if (!text) {
    showToast("复盘还没有生成，暂时不能复制", "info");
    return;
  }
  await copyWithFallback(text, {
    successMessage: "战报已复制，打开微信直接粘贴即可",
    manualTitle: "一键复制微信纯文本战报",
  });
}

async function makeCardAction() {
  if (ui.cardBusy) return;
  const s = game.state;
  if (!s?.review) {
    showToast("复盘还没有生成，暂时不能生成战报卡片", "info");
    return;
  }
  ui.cardBusy = true;
  renderPreserve();
  try {
    const result = await generateReportCard(s);
    ui.cardBusy = false;
    ui.modal = { type: "card", ...result };
    renderPreserve();
  } catch (error) {
    console.error("[card] generation failed", error);
    ui.cardBusy = false;
    showToast("战报卡片生成失败，请稍后重试", "error");
    renderPreserve();
  }
}

function clearCurrentSavedSession() {
  if (game.mode === "ai") clearAiSession();
  else if (game.mode === "friend" && game.roomCode) clearRoomSession(game.roomCode);
}

function resetToScreen(screen, { clearCurrent = false } = {}) {
  if (clearCurrent) clearCurrentSavedSession();
  generation += 1;
  resetNet();
  game = emptyGame();
  ui.selected = [];
  ui.pendingMove = null;
  ui.moveSending = false;
  ui.busy = null;
  ui.cardBusy = false;
  ui.reviewNotice = "";
  ui.feedbackPromptedKey = null;
  ui.feedbackDraft = "";
  ui.feedbackError = "";
  ui.modal = null;
  ui.screen = screen;
  clearRoomUrl();
  render({ preserveScroll: false });
}

function leaveToHome({ clearCurrent = false } = {}) {
  resetToScreen("home", { clearCurrent });
}

function playAgain() {
  const previousMode = game.mode;
  if (previousMode === "ai") {
    resetToScreen("ai-setup", { clearCurrent: true });
  } else {
    resetToScreen("room-menu", { clearCurrent: true });
    ui.roomTab = "create";
    ui.joinCode = "";
    ui.roomFromInvite = false;
    render({ preserveScroll: false });
  }
}

function openFeedbackModal() {
  const s = game.state;
  if (!s || s.status !== "finished" || s.reviewStatus !== "ready" || !s.review) return;
  if (s.feedback) {
    if (game.mode !== "friend" || s.feedback.status !== "collecting" || feedbackStatusFor(s, game.side) !== "waiting") return;
  } else if (feedbackRemaining(s) <= 0) return;
  if (net.feedbackInFlight || net.reviewInFlight) return;
  ui.feedbackError = "";
  ui.modal = { type: "feedback" };
  renderModal();
}

function handleFeedbackSubmit(rawText) {
  const s = game.state;
  if (!s || s.reviewStatus !== "ready" || !s.review) return;
  if (net.feedbackInFlight || net.reviewInFlight) return;
  const text = Array.from(String(rawText ?? "")).slice(0, FEEDBACK_MAX_CHARS).join("").trim();
  if (!text) {
    ui.feedbackDraft = "";
    ui.feedbackError = "写下你觉得哪里不服，再提交反馈";
    renderModal();
    return;
  }
  void submitFeedback(text, { skip: false });
}

function feedbackSecondaryAction() {
  if (canSkipPendingFeedback(game.state)) {
    void submitFeedback("", { skip: true });
    return;
  }
  closeModal();
}

async function submitFeedback(rawText, { skip = false } = {}) {
  const s = game.state;
  if (!s || s.status !== "finished" || s.reviewStatus !== "ready" || !s.review) return;
  if (net.feedbackInFlight || net.reviewInFlight) return;
  if (skip && !canSkipPendingFeedback(s)) return;
  const text = Array.from(String(rawText ?? "")).slice(0, FEEDBACK_MAX_CHARS).join("").trim();

  const gen = generation;
  ui.feedbackDraft = text;
  ui.feedbackError = "";
  ui.reviewNotice = "";
  ui.modal = null;
  net.reviewBlocked = false;
  net.lastReviewAttempt = 0;
  net.feedbackInFlight = true;
  renderModal();
  renderPreserve();

  try {
    for (let attempt = 0; attempt < 3; attempt += 1) {
      if (gen !== generation) return;
      const current = game.state;
      if (!current || current.reviewStatus !== "ready" || !current.review) return;
      if (game.mode === "friend" && current.feedback && current.feedback.status !== "collecting") return;
      const body = game.mode === "ai"
        ? { action: "feedback", gameId: game.id, text: skip ? "" : text }
        : { action: "feedback", code: game.roomCode, version: current.version, text: skip ? "" : text };
      try {
        const payload = await apiRequest(game.mode === "ai" ? "/api/bp" : "/api/room", {
          method: "POST",
          body,
          playerToken: game.token,
          timeoutMs: 60000,
        });
        if (gen !== generation) return;
        applyPayload(payload, { preserveScroll: true });
        if (payload.state.reviewStatus === "ready") void refreshBillingQuiet();
        return;
      } catch (error) {
        if (gen !== generation) return;
        if (game.mode === "friend" && error.code === "STALE_STATE" && error.payload?.state) {
          // The other captain's answer or a retried request won the version race; sync and retry mine.
          applyPayload(error.payload, { preserveScroll: true });
          const fresh = game.state;
          if (
            fresh?.reviewStatus === "ready" &&
            fresh.review &&
            fresh.feedback?.status === "collecting" &&
            feedbackStatusFor(fresh, game.side) === "waiting"
          ) {
            await new Promise((resolve) => window.setTimeout(resolve, 100 + Math.floor(Math.random() * 180)));
            continue;
          }
          return;
        }
        if (error.code === "GAME_NOT_FOUND" || error.code === "ROOM_NOT_FOUND" || error.status === 404 || error.status === 403) {
          handleLostGame("对局或房间已过期");
          return;
        }
        const networky = error.code === "NETWORK" || error.code === "TIMEOUT" || error.status === 408 || error.status === 0;
        const message = networky ? "反馈没有提交成功，请检查网络后再试" : error.message || "反馈没有提交成功，请稍后再试";
        ui.feedbackError = message;
        const fresh = game.state;
        const canReopen = Boolean(fresh?.reviewStatus === "ready" && fresh.review && (
          fresh.feedback
            ? fresh.feedback.status === "collecting" && feedbackStatusFor(fresh, game.side) === "waiting"
            : feedbackRemaining(fresh) > 0
        ));
        if (canReopen) {
          ui.modal = { type: "feedback" };
          renderModal();
        } else {
          showToast(message, "error");
        }
        renderPreserve();
        return;
      }
    }
    if (gen === generation) {
      const fresh = game.state;
      if (fresh?.reviewStatus === "ready" && fresh.review && fresh.feedback?.status === "collecting" && feedbackStatusFor(fresh, game.side) === "waiting") {
        ui.feedbackError = "房间状态刚刚更新，请再点一次提交";
        ui.modal = { type: "feedback" };
        renderModal();
      }
    }
  } finally {
    if (gen === generation) {
      net.feedbackInFlight = false;
      renderPreserve();
    }
  }
}

function retryReview() {
  ui.reviewNotice = "";
  net.reviewBlocked = false;
  net.reviewNetworkRetries = 0;
  net.lastReviewAttempt = 0;
  net.lastPollAt = 0;
  triggerReview();
  renderPreserve();
}

function handleModalCodeInput(value) {
  ui.redeemInput = value;
}

async function submitRedeemForm(form) {
  if (ui.busy === "redeem") return;
  const input = form.querySelector("[data-redeem-code]");
  const code = String(input?.value || ui.redeemInput || "").trim();
  ui.redeemInput = code;
  if (!code) {
    ui.redeemError = "请输入卡密";
    renderModal();
    return;
  }
  ui.busy = "redeem";
  ui.redeemError = "";
  const btn = form.querySelector("[data-redeem-submit]");
  if (btn) btn.disabled = true;
  try {
    const payload = await redeemCode(code);
    ui.billing = { ...ui.billing, ...payload.quota };
    ui.busy = null;
    ui.redeemInput = "";
    ui.redeemError = "";
    ui.modal = null;
    renderModal();
    showToast(`兑换成功，已到账 ${payload.added} 次`, "success");
    ui.reviewNotice = "";
    net.reviewBlocked = false;
    net.lastReviewAttempt = 0;
    renderPreserve();
  } catch (error) {
    ui.busy = null;
    ui.redeemError = error.message || "兑换失败，请检查卡密后重试";
    renderModal();
  }
}

function copyInviteAction() {
  const code = game.roomCode || game.state?.code;
  if (!code) return;
  const text = `【遗产征召】来打一局 Dota 1 6.83d 随机池 BP！\n房间号：${code}\n点击加入：${inviteUrl(code)}`;
  void copyWithFallback(text, { successMessage: "邀请文案已复制，去微信粘贴给好友吧", manualTitle: "复制好友约战邀请" });
}

function copyLinkAction() {
  const code = game.roomCode || game.state?.code;
  if (!code) return;
  void copyWithFallback(inviteUrl(code), { successMessage: "房间链接已复制", manualTitle: "复制房间链接" });
}

// ─────────────────────────────────────────────────────────────────────────────
// Event wiring + boot
// ─────────────────────────────────────────────────────────────────────────────

async function handleAction(action, el, event) {
  switch (action) {
    case "go-home":
      leaveToHome({ clearCurrent: false });
      break;
    case "leave-to-home":
      leaveToHome({ clearCurrent: false });
      break;
    case "home-from-report":
      leaveToHome({ clearCurrent: true });
      break;
    case "open-ai-setup":
      ui.screen = "ai-setup";
      render({ preserveScroll: false });
      break;
    case "open-room-menu":
      ui.screen = "room-menu";
      ui.roomTab = "create";
      ui.joinCode = "";
      ui.roomFromInvite = false;
      render({ preserveScroll: false });
      break;
    case "room-tab":
      ui.roomTab = el.dataset.tab === "join" ? "join" : "create";
      render({ preserveScroll: false });
      break;
    case "choose-ai-side":
      if (el.dataset.side === "radiant" || el.dataset.side === "dire") { ui.aiSide = el.dataset.side; renderPreserve(); }
      break;
    case "choose-ai-timed":
      ui.aiTimed = el.dataset.timed === "true";
      renderPreserve();
      break;
    case "choose-room-side":
      if (el.dataset.side === "radiant" || el.dataset.side === "dire") { ui.roomSide = el.dataset.side; renderPreserve(); }
      break;
    case "choose-room-timed":
      ui.roomTimed = el.dataset.timed === "true";
      renderPreserve();
      break;
    case "start-ai":
      await startAiGame();
      break;
    case "create-room":
      await createRoom();
      break;
    case "start-room":
      await startRoomDraft();
      break;
    case "resume-ai":
      await resumeAi();
      break;
    case "resume-room":
      await resumeLatestRoom();
      break;
    case "select-hero":
      toggleHero(el.dataset.hero || "");
      break;
    case "clear-selection":
      if (!ui.moveSending) {
        ui.selected = [];
        ui.pendingMove = null;
        renderPreserve();
      }
      break;
    case "confirm-move":
      await confirmMove();
      break;
    case "copy-invite":
      copyInviteAction();
      break;
    case "copy-link":
      copyLinkAction();
      break;
    case "copy-report":
      await copyReportAction();
      break;
    case "make-card":
      await makeCardAction();
      break;
    case "retry-review":
      retryReview();
      break;
    case "open-feedback-modal":
      openFeedbackModal();
      break;
    case "feedback-submit": {
      const input = document.getElementById("feedback-input");
      handleFeedbackSubmit(input ? input.value : ui.feedbackDraft);
      break;
    }
    case "feedback-secondary":
      feedbackSecondaryAction();
      break;
    case "feedback-skip":
      void submitFeedback("", { skip: true });
      break;
    case "play-again":
      playAgain();
      break;
    case "close-modal":
      closeModal();
      break;
    case "open-redeem":
      ui.redeemError = "";
      ui.redeemInput = "";
      ui.modal = { type: "redeem" };
      renderModal();
      break;
    case "toggle-bgm":
      setBgmEnabled(!bgm.enabled);
      break;
    case "retry-manual-copy": {
      const text = ui.modal?.type === "copy" ? ui.modal.text : "";
      if (!text) break;
      const ok = await copyText(text);
      if (ok) {
        ui.modal = null;
        renderModal();
        showToast("已复制", "success");
      } else {
        showToast("仍然无法自动复制，请长按文字框手动复制", "error");
      }
      break;
    }
    case "reload-app":
      window.location.reload();
      break;
    default:
      break;
  }
}

function bindGlobalEvents() {
  document.addEventListener("click", (event) => {
    const target = event.target;
    if (!(target instanceof Element)) return;
    if (target.id === "modal-backdrop") {
      closeModal();
      return;
    }
    if (target.id === "manual-copy-text") {
      const ta = target;
      ta.focus();
      ta.select();
      return;
    }
    const el = target.closest("[data-action]");
    if (!el) return;
    if (el.disabled) return;
    if (ui.busy && el.dataset.action !== "close-modal") {
      // Setup buttons are disabled in markup; this guard also prevents double-click races.
      if (["start-ai", "create-room", "confirm-move", "start-room", "resume-ai", "resume-room"].includes(el.dataset.action)) return;
    }
    const action = el.dataset.action;
    Promise.resolve(handleAction(action, el, event)).catch((error) => {
      console.error("[action]", action, error);
      showToast("操作没有成功，请稍后重试", "error");
    });
  });

  document.addEventListener("submit", (event) => {
    const form = event.target instanceof Element ? event.target.closest("form[data-form]") : null;
    if (!form) return;
    event.preventDefault();
    if (form.dataset.form === "join") {
      const input = form.querySelector("[data-join-code]");
      void joinRoomByCode(input?.value || ui.joinCode);
    } else if (form.dataset.form === "redeem") {
      void submitRedeemForm(form);
    }
  });

  document.addEventListener("input", (event) => {
    const target = event.target;
    if (target instanceof HTMLTextAreaElement) {
      if (target.matches("[data-feedback-input]")) {
        ui.feedbackDraft = target.value;
        const counter = document.querySelector("[data-feedback-count]");
        if (counter) counter.textContent = `${Array.from(target.value).length} / ${FEEDBACK_MAX_CHARS}`;
      }
      return;
    }
    if (!(target instanceof HTMLInputElement)) return;
    if (target.matches("[data-join-code]")) {
      const normalized = normalizeJoinInput(target.value);
      if (target.value !== normalized) target.value = normalized;
      ui.joinCode = normalized;
      const btn = document.querySelector("[data-join-submit]");
      if (btn) btn.disabled = normalized.length !== 6 || ui.busy === "join-room";
    } else if (target.matches("[data-redeem-code]")) {
      handleModalCodeInput(target.value);
    }
  });

  // In case a portrait file is missing, reveal the styled letter fallback underneath.
  document.addEventListener(
    "error",
    (event) => {
      const target = event.target;
      if (target instanceof HTMLImageElement) target.hidden = true;
    },
    true,
  );

  document.addEventListener("visibilitychange", () => {
    if (document.hidden) {
      pauseBgm();
      return;
    }
    tryStartBgm();
    net.lastPollAt = 0;
    net.lastAiAttempt = 0;
    heartbeat();
  });
  window.addEventListener("pagehide", pauseBgm);
  window.addEventListener("pageshow", () => { if (bgm.enabled) tryStartBgm(); });
  window.addEventListener("online", () => {
    net.lastPollAt = 0;
    net.lastAiAttempt = 0;
    heartbeat();
  });
}

async function boot() {
  bindGlobalEvents();
  setupBgmUnlock();
  window.setInterval(heartbeat, 250);

  try {
    const session = await initDeviceSession();
    if (session?.quota) ui.billing = { ...ui.billing, ...session.quota };
  } catch {
    /* keep free defaults if the session endpoint is temporarily unavailable */
  }

  const params = new URLSearchParams(window.location.search);
  const roomParam = normalizeJoinInput(params.get("room") || "");
  if (roomParam.length === 6) {
    const saved = getRoomSession(roomParam);
    if (saved?.token) {
      try {
        const payload = await apiRequest(`/api/room?code=${encodeURIComponent(roomParam)}`, {
          method: "GET",
          playerToken: saved.token,
          timeoutMs: 14000,
        });
        adoptGame({ mode: "friend", state: payload.state, token: saved.token, serverNow: payload.serverNow });
        return;
      } catch (error) {
        if (error.code === "ROOM_NOT_FOUND" || error.code === "NOT_IN_ROOM" || error.status === 404 || error.status === 403) {
          clearRoomSession(roomParam);
        } else {
          showToast(error.message || "恢复房间失败，请稍后重试", "error");
        }
      }
    }
    ui.roomTab = "join";
    ui.joinCode = roomParam;
    ui.roomFromInvite = true;
    ui.screen = "room-menu";
    render({ preserveScroll: false });
    return;
  }

  ui.screen = "home";
  clearRoomUrl();
  render({ preserveScroll: false });
}

boot().catch((error) => {
  console.error("[boot] failed", error);
  ui.screen = "home";
  render({ preserveScroll: false });
});
