// Plain-text report formatted for WeChat: no Markdown, no HTML, no emoji dependencies.
import { HERO_BY_ID } from "../heroes.js";
import {
  SIDE_LABEL,
  actorLabel,
  favoredLabel,
  formatDateTime,
  groupedPool,
  teamPickHeroes,
} from "./draft-utils.js";

export function buildReportText(state) {
  const review = state.review;
  if (!review) return "";
  const lines = [];

  lines.push("DOTA 1 · 6.83d 随机池 BP 战报");
  lines.push("——————————————");
  lines.push(`模式：${state.mode === "ai" ? "人机对战" : "好友约战"}｜${state.timed ? `限时 ${Math.round((state.turnMs || 60000) / 1000)} 秒/回合` : "不限时"}`);
  if (state.code) lines.push(`房间号：${state.code}`);
  if (state.finishedAt) lines.push(`结束时间：${formatDateTime(state.finishedAt)}`);
  lines.push("");

  lines.push("一、初始英雄池（28 名）");
  for (const group of groupedPool(state)) {
    lines.push(`【${group.label} · ${group.heroes.length} 名】`);
    lines.push(group.heroes.map(({ hero, outcome }) => `${hero.name}（${outcome ? outcome.label : "未选"}）`).join("、"));
  }
  lines.push("");

  lines.push("二、完整 Ban/Pick 过程");
  state.actions.forEach((action, index) => {
    const step = state.steps?.[action.turn];
    const label = step?.label || action.label || `${action.side} ${action.phase}`;
    const extras = [];
    if (action.actor === "timeout") extras.push("超时自动");
    else if (action.actor === "ai") extras.push(actorLabel(action));
    const heroText = action.heroIds
      .map((id, i) => {
        const hero = HERO_BY_ID[id];
        const comment = action.comments?.[i];
        return `${hero?.name || id}${comment ? `（${comment}）` : ""}`;
      })
      .join("；");
    lines.push(`${String(index + 1).padStart(2, "0")}｜${label}${extras.length ? `（${extras.join("·")}）` : ""}：${heroText}`);
  });
  lines.push("");

  lines.push("终局阵容");
  for (const side of ["radiant", "dire"]) {
    const picks = teamPickHeroes(state, side);
    lines.push(`${SIDE_LABEL[side]}：${picks.map((hero, i) => `${i + 1}P ${hero.name}`).join("、")}`);
  }
  lines.push("");

  lines.push("三、五维评分（每项 10 分，满分 50）");
  for (const side of ["radiant", "dire"]) {
    const card = review.scores[side];
    lines.push(
      `${SIDE_LABEL[side]}｜对线/前期 ${card.lane}｜中期推进 ${card.midgame}｜团战控制 ${card.teamfight}｜后期上限 ${card.lategame}｜BP 克制 ${card.draft}｜总分 ${card.total}/50`,
    );
  }
  lines.push("");

  lines.push("四、预估胜率区间");
  lines.push(`近卫 ${review.winrate.radiant.min}%–${review.winrate.radiant.max}%　vs　天灾 ${review.winrate.dire.min}%–${review.winrate.dire.max}%`);
  lines.push(`AI 教练判断：${favoredLabel(review)}`);
  lines.push("");

  lines.push("五、核心胜负手");
  review.keyFactors.forEach((factor, index) => lines.push(`${index + 1}. ${factor}`));
  lines.push("");

  lines.push("六、一句话总结");
  lines.push(review.summary);
  lines.push("");
  lines.push("—— 遗产征召 · Dota 1 6.83d BP 模拟器");

  return lines.join("\n");
}
