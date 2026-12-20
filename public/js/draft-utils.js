// Client-side view helpers. No game state is decided here; everything comes from the Worker.
import { HERO_BY_ID, ATTR_INFO, ATTR_ORDER } from "../heroes.js";

export const SIDE_LABEL = Object.freeze({ radiant: "近卫", dire: "天灾" });
export const SIDE_EN = Object.freeze({ radiant: "RADIANT", dire: "DIRE" });
export const DIMENSIONS = Object.freeze([
  { key: "lane", label: "对线/前期", short: "对线" },
  { key: "midgame", label: "中期推进", short: "推进" },
  { key: "teamfight", label: "团战控制", short: "团战" },
  { key: "lategame", label: "后期上限", short: "后期" },
  { key: "draft", label: "BP 克制", short: "克制" },
]);

export function attrLabel(attr) {
  return ATTR_INFO[attr]?.label || attr;
}

/** Map heroId → { kind, side, number, label, short } for all locked heroes. */
export function computeHeroOutcomes(state) {
  const map = new Map();
  const ban = { radiant: 0, dire: 0 };
  const pick = { radiant: 0, dire: 0 };
  for (const action of state.actions || []) {
    for (const id of action.heroIds) {
      if (action.phase === "ban") {
        ban[action.side] += 1;
        const n = ban[action.side];
        map.set(id, {
          kind: "ban",
          phase: "ban",
          side: action.side,
          number: n,
          label: `${SIDE_LABEL[action.side]} Ban ${n}`,
          short: `${SIDE_LABEL[action.side]} Ban ${n}`,
        });
      } else {
        pick[action.side] += 1;
        const n = pick[action.side];
        map.set(id, {
          kind: "pick",
          phase: "pick",
          side: action.side,
          number: n,
          label: `${SIDE_LABEL[action.side]} ${n}P`,
          short: `${SIDE_LABEL[action.side]} ${n}P`,
        });
      }
    }
  }
  return map;
}

export function groupedPool(state) {
  const outcomes = computeHeroOutcomes(state);
  return ATTR_ORDER.map((attr) => ({
    attr,
    label: ATTR_INFO[attr].label,
    short: ATTR_INFO[attr].short,
    color: ATTR_INFO[attr].color,
    heroes: state.pool
      .filter((id) => HERO_BY_ID[id]?.attr === attr)
      .map((id) => ({ hero: HERO_BY_ID[id], outcome: outcomes.get(id) || null })),
  }));
}

/** Array of up to 5 picked heroes for one side, in pick order. */
export function teamPickHeroes(state, side) {
  const result = [];
  for (const action of state.actions || []) {
    if (action.phase !== "pick" || action.side !== side) continue;
    for (const id of action.heroIds) result.push(HERO_BY_ID[id]);
  }
  return result;
}

/** Four scheduled ban slots in actual order, with hero filled when already banned. */
export function banSlots(state) {
  const plan = [
    { side: "radiant", label: "近 1" },
    { side: "dire", label: "天 1" },
    { side: "radiant", label: "近 2" },
    { side: "dire", label: "天 2" },
  ];
  const banned = [];
  for (const action of state.actions || []) {
    if (action.phase !== "ban") continue;
    for (const id of action.heroIds) banned.push({ side: action.side, hero: HERO_BY_ID[id] });
  }
  return plan.map((item, index) => ({ ...item, hero: banned[index]?.hero || null }));
}

export function finalLineups(state) {
  return {
    radiant: teamPickHeroes(state, "radiant"),
    dire: teamPickHeroes(state, "dire"),
  };
}

export function formatDateTime(ms) {
  if (!ms) return "";
  try {
    const d = new Date(ms);
    const pad = (n) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  } catch {
    return "";
  }
}

export function timingLabel(state) {
  if (!state.timed) return "不限时";
  const seconds = Math.round((state.turnMs || 60000) / 1000);
  return `限时 ${seconds} 秒/回合`;
}

export function modeLabel(state) {
  return state.mode === "ai" ? "人机对战" : "好友约战";
}

export function actorLabel(action) {
  if (action.actor === "ai") return action.source === "fallback" ? "AI · 备用策略" : "AI 教练";
  if (action.actor === "timeout") return "超时自动";
  return "玩家";
}

export function favoredLabel(review) {
  if (!review) return "";
  if (review.favored === "dire") return "天灾更被看好";
  if (review.favored === "radiant") return "近卫更被看好";
  return "双方五五开";
}

export function outcomeText(outcome) {
  if (!outcome) return "未选";
  return outcome.kind === "ban" ? outcome.label : `${outcome.label} · Pick`;
}

export function displayComment(action) {
  if (!action.comments?.length) return "";
  return action.comments.filter(Boolean).join(" / ");
}

export function lineLabels(state) {
  const result = [];
  for (const action of state.actions || []) {
    result.push({ action, heroes: action.heroIds.map((id) => HERO_BY_ID[id]), step: state.steps?.[action.turn] });
  }
  return result;
}

export { ATTR_INFO, ATTR_ORDER };
