// Long-form report poster rendered with the Canvas 2D API only (no html2canvas / external libs).
// The result is a JPEG data URL that the page shows inside an <img> for WeChat long-press saving.
import { HERO_BY_ID, ATTR_INFO } from "../heroes.js";
import {
  DIMENSIONS,
  SIDE_EN,
  SIDE_LABEL,
  actorLabel,
  favoredLabel,
  formatDateTime,
  groupedPool,
  teamPickHeroes,
} from "./draft-utils.js";

const W = 1080;
const H_MAX = 8600;
const PAD = 64;
const CW = W - PAD * 2;
const FONT_FAMILY = '"PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Noto Sans SC", "Helvetica Neue", Arial, sans-serif';
const T = {
  text: "#f5f1e8",
  muted: "#96a2b8",
  faint: "#677389",
  gold: "#f2c66d",
  panel: "#111a2c",
  panelSoft: "#0e1626",
  line: "rgba(255,255,255,0.10)",
};
const SIDE = {
  radiant: { main: "#43d99a", dim: "#7fbfa5", soft: "rgba(67,217,154,0.12)" },
  dire: { main: "#ff667c", dim: "#d3909c", soft: "rgba(255,102,124,0.12)" },
};

const fontOf = (weight, size) => `${weight} ${size}px ${FONT_FAMILY}`;

function hexToRgba(hex, alpha = 1) {
  let h = String(hex).replace("#", "");
  if (h.length === 3) h = h.split("").map((c) => c + c).join("");
  const n = Number.parseInt(h, 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`;
}

function roundRectPath(ctx, x, y, w, h, r) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

function fillRound(ctx, x, y, w, h, r, fill) {
  roundRectPath(ctx, x, y, w, h, r);
  ctx.fillStyle = fill;
  ctx.fill();
}

function strokeRound(ctx, x, y, w, h, r, stroke, lineWidth = 2) {
  roundRectPath(ctx, x, y, w, h, r);
  ctx.strokeStyle = stroke;
  ctx.lineWidth = lineWidth;
  ctx.stroke();
}

function drawText(ctx, text, x, y, opts = {}) {
  const { size = 28, weight = 500, color = T.text, align = "left", baseline = "top" } = opts;
  ctx.font = fontOf(weight, size);
  ctx.fillStyle = color;
  ctx.textAlign = align;
  ctx.textBaseline = baseline;
  ctx.fillText(String(text ?? ""), x, y);
  ctx.textAlign = "left";
  ctx.textBaseline = "top";
}

function measureText(ctx, text, weight, size) {
  ctx.font = fontOf(weight, size);
  return ctx.measureText(String(text)).width;
}

function fitText(ctx, text, maxWidth, weight, size) {
  ctx.font = fontOf(weight, size);
  const source = String(text ?? "");
  if (ctx.measureText(source).width <= maxWidth) return source;
  const chars = Array.from(source);
  while (chars.length > 1) {
    chars.pop();
    if (ctx.measureText(`${chars.join("")}…`).width <= maxWidth) return `${chars.join("")}…`;
  }
  return "…";
}

function wrapText(ctx, text, maxWidth, weight, size) {
  ctx.font = fontOf(weight, size);
  const chars = Array.from(String(text ?? "").replace(/\s+/g, " ").trim());
  const lines = [];
  let line = "";
  for (const ch of chars) {
    const test = line + ch;
    if (line && ctx.measureText(test).width > maxWidth) {
      lines.push(line);
      line = ch;
    } else {
      line = test;
    }
  }
  if (line) lines.push(line);
  return lines.length ? lines : [""];
}

function drawBadge(ctx, text, x, y, color = T.gold, size = 20) {
  ctx.font = fontOf(700, size);
  const w = ctx.measureText(text).width + 24;
  fillRound(ctx, x, y, w, size + 16, (size + 16) / 2, hexToRgba(color, 0.13));
  strokeRound(ctx, x, y, w, size + 16, (size + 16) / 2, hexToRgba(color, 0.32), 1.5);
  drawText(ctx, text, x + w / 2, y + (size + 16) / 2, { size, weight: 700, color, align: "center", baseline: "middle" });
  return w;
}

function sectionHeading(ctx, title, y, rightText = "") {
  fillRound(ctx, PAD, y + 8, 6, 32, 3, T.gold);
  drawText(ctx, title, PAD + 22, y, { size: 38, weight: 800, color: T.text });
  if (rightText) drawText(ctx, rightText, W - PAD, y + 12, { size: 23, weight: 500, color: T.muted, align: "right" });
  return y + 62;
}

function drawAvatar(ctx, hero, x, y, size, images, radius = size * 0.22) {
  const image = images.get(hero.id);
  ctx.save();
  roundRectPath(ctx, x, y, size, size, radius);
  ctx.clip();
  if (image) {
    ctx.drawImage(image, x, y, size, size);
  } else {
    ctx.fillStyle = hexToRgba(ATTR_INFO[hero.attr]?.color || "#64748b", 0.45);
    ctx.fillRect(x, y, size, size);
    drawText(ctx, hero.name.slice(0, 1), x + size / 2, y + size / 2, {
      size: size * 0.42,
      weight: 800,
      color: T.text,
      align: "center",
      baseline: "middle",
    });
  }
  ctx.restore();
  strokeRound(ctx, x, y, size, size, radius, "rgba(255,255,255,0.16)", Math.max(1.5, size * 0.025));
}

function drawBackground(ctx, state) {
  const bg = ctx.createLinearGradient(0, 0, 0, H_MAX);
  bg.addColorStop(0, "#0b1322");
  bg.addColorStop(0.35, "#080e19");
  bg.addColorStop(1, "#060a12");
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H_MAX);

  const g1 = ctx.createRadialGradient(1040, 30, 10, 1040, 30, 760);
  g1.addColorStop(0, "rgba(255,102,124,0.20)");
  g1.addColorStop(1, "rgba(255,102,124,0)");
  ctx.fillStyle = g1;
  ctx.fillRect(0, 0, W, 900);

  const g2 = ctx.createRadialGradient(-40, 520, 10, -40, 520, 720);
  g2.addColorStop(0, "rgba(67,217,154,0.15)");
  g2.addColorStop(1, "rgba(67,217,154,0)");
  ctx.fillStyle = g2;
  ctx.fillRect(0, 0, 900, 1500);

  const g3 = ctx.createRadialGradient(820, 4300, 10, 820, 4300, 820);
  g3.addColorStop(0, "rgba(242,198,109,0.09)");
  g3.addColorStop(1, "rgba(242,198,109,0)");
  ctx.fillStyle = g3;
  ctx.fillRect(0, 3200, W, 2200);
}

function drawHeader(ctx, state) {
  // Fine gold rules + small monogram
  fillRound(ctx, PAD, 68, 46, 46, 13, "rgba(242,198,109,0.13)");
  strokeRound(ctx, PAD, 68, 46, 46, 13, "rgba(242,198,109,0.45)", 2);
  drawText(ctx, "BP", PAD + 23, 91, { size: 22, weight: 900, color: T.gold, align: "center", baseline: "middle" });
  drawText(ctx, "LEGACY DRAFT  ·  6.83d", PAD + 64, 74, { size: 24, weight: 800, color: T.gold });
  drawText(ctx, "CD MODE  /  28 HEROES", W - PAD, 76, { size: 21, weight: 700, color: T.faint, align: "right" });

  const titleGradient = ctx.createLinearGradient(PAD, 0, W - PAD, 0);
  titleGradient.addColorStop(0, "#fff1ca");
  titleGradient.addColorStop(0.55, "#f2c66d");
  titleGradient.addColorStop(1, "#d99d45");
  ctx.font = fontOf(900, 86);
  ctx.fillStyle = titleGradient;
  ctx.textAlign = "left";
  ctx.textBaseline = "top";
  ctx.fillText("终局复盘战报", PAD - 2, 122);

  const sub = `${state.mode === "ai" ? "人机对战" : "好友约战"}  ·  ${state.timed ? `限时 ${Math.round((state.turnMs || 60000) / 1000)} 秒 / 回合` : "不限时"}  ·  六张遗产，一局 BP`;
  drawText(ctx, sub, PAD, 232, { size: 27, weight: 500, color: T.muted });
  drawText(ctx, state.finishedAt ? formatDateTime(state.finishedAt) : "", W - PAD, 235, { size: 23, weight: 500, color: T.faint, align: "right" });

  // Divider
  ctx.fillStyle = T.line;
  ctx.fillRect(PAD, 286, CW, 2);
  fillRound(ctx, PAD, 285, 110, 4, 2, T.gold);
  return 318;
}

function drawVerdict(ctx, y, state, review) {
  const h = 324;
  fillRound(ctx, PAD, y, CW, h, 32, T.panel);
  strokeRound(ctx, PAD, y, CW, h, 32, "rgba(255,255,255,0.11)", 2);
  const g = ctx.createLinearGradient(PAD, y, W - PAD, y + h);
  g.addColorStop(0, "rgba(67,217,154,0.07)");
  g.addColorStop(1, "rgba(255,102,124,0.08)");
  fillRound(ctx, PAD, y, CW, h, 32, g);

  drawText(ctx, "AI 胜率预测", PAD + 34, y + 26, { size: 24, weight: 800, color: T.gold });
  drawText(ctx, "模型基于双方 BP 的复盘判断", W - PAD - 34, y + 29, { size: 21, weight: 500, color: T.faint, align: "right" });

  const rw = review.winrate.radiant;
  const dw = review.winrate.dire;
  drawText(ctx, SIDE_LABEL.radiant, PAD + 34, y + 68, { size: 33, weight: 800, color: SIDE.radiant.main });
  drawText(ctx, `${rw.min}%–${rw.max}%`, PAD + 34, y + 112, { size: 72, weight: 900, color: T.text });
  drawText(ctx, SIDE_LABEL.dire, W - PAD - 34, y + 68, { size: 33, weight: 800, color: SIDE.dire.main, align: "right" });
  drawText(ctx, `${dw.min}%–${dw.max}%`, W - PAD - 34, y + 112, { size: 72, weight: 900, color: T.text, align: "right" });

  fillRound(ctx, W / 2 - 35, y + 112, 70, 42, 14, "rgba(255,255,255,0.07)");
  drawText(ctx, "VS", W / 2, y + 133, { size: 21, weight: 800, color: T.muted, align: "center", baseline: "middle" });

  const barX = PAD + 34;
  const barY = y + 222;
  const barW = CW - 68;
  const barH = 18;
  fillRound(ctx, barX, barY, barW, barH, 9, "rgba(255,255,255,0.08)");
  const split = barX + (barW * (100 - (dw.min + dw.max) / 2)) / 100;
  ctx.save();
  roundRectPath(ctx, barX, barY, barW, barH, 9);
  ctx.clip();
  const rg = ctx.createLinearGradient(barX, 0, split, 0);
  rg.addColorStop(0, "#2dbb83");
  rg.addColorStop(1, "#76f3c1");
  ctx.fillStyle = rg;
  ctx.fillRect(barX, barY, split - barX, barH);
  const dg = ctx.createLinearGradient(split, 0, barX + barW, 0);
  dg.addColorStop(0, "#ff8a9a");
  dg.addColorStop(1, "#e54d67");
  ctx.fillStyle = dg;
  ctx.fillRect(split, barY, barX + barW - split, barH);
  ctx.fillStyle = "rgba(8,13,24,0.9)";
  ctx.fillRect(split - 2, barY, 4, barH);
  ctx.restore();

  drawText(ctx, `AI 教练判断：${favoredLabel(review)}`, barX, y + 264, { size: 25, weight: 700, color: T.gold });
  drawText(ctx, "胜率区间仅供娱乐参考", barX + barW, y + 267, { size: 21, weight: 500, color: T.faint, align: "right" });
  return y + h + 40;
}

function drawLineups(ctx, y, state, images) {
  y = sectionHeading(ctx, "终局阵容", y, "按 Pick 顺序 · 5 v 5");
  const gap = 14;
  const colW = (CW - gap * 4) / 5;
  for (const side of ["radiant", "dire"]) {
    const picks = teamPickHeroes(state, side);
    drawText(ctx, SIDE_LABEL[side], PAD, y + 2, { size: 29, weight: 800, color: SIDE[side].main });
    drawText(ctx, SIDE_EN[side], PAD + 72, y + 10, { size: 17, weight: 800, color: T.faint });
    drawText(ctx, side === "radiant" ? "天辉之愿，守卫家园" : "夜色之下，逆转战局", W - PAD, y + 8, {
      size: 21,
      weight: 500,
      color: T.faint,
      align: "right",
    });
    const rowY = y + 46;
    for (let i = 0; i < 5; i += 1) {
      const x = PAD + i * (colW + gap);
      const hero = picks[i];
      if (hero) {
        drawAvatar(ctx, hero, x, rowY, 66, images, 17);
        fillRound(ctx, x + 44, rowY + 44, 34, 24, 8, "rgba(8,13,24,0.9)");
        drawText(ctx, `${i + 1}P`, x + 61, rowY + 56, { size: 15, weight: 800, color: SIDE[side].main, align: "center", baseline: "middle" });
        drawText(ctx, fitText(ctx, hero.name, colW - 4, 600, 25), x + colW / 2, rowY + 78, {
          size: 25,
          weight: 600,
          color: T.text,
          align: "center",
        });
      } else {
        fillRound(ctx, x, rowY, 66, 66, 17, "rgba(255,255,255,0.04)");
        drawText(ctx, "—", x + 33, rowY + 33, { size: 28, weight: 500, color: T.faint, align: "center", baseline: "middle" });
      }
    }
    y = rowY + 118;
  }
  return y + 10;
}

function drawPool(ctx, y, state, images) {
  y = sectionHeading(ctx, "初始英雄池", y, "28 名 · 完全随机 · 按主属性分组");
  const gapX = 14;
  const gapY = 10;
  const itemW = (CW - gapX * 3) / 4;
  for (const group of groupedPool(state)) {
    const color = ATTR_INFO[group.attr].color;
    fillRound(ctx, PAD, y + 7, 34, 34, 10, hexToRgba(color, 0.18));
    drawText(ctx, ATTR_INFO[group.attr].short, PAD + 17, y + 24, { size: 21, weight: 800, color, align: "center", baseline: "middle" });
    drawText(ctx, group.label, PAD + 46, y + 4, { size: 28, weight: 800, color: T.text });
    drawText(ctx, `· ${group.heroes.length} 名`, PAD + 112, y + 9, { size: 22, weight: 500, color: T.faint });
    y += 48;
    if (!group.heroes.length) {
      drawText(ctx, "本次随机池没有该属性英雄", PAD + 4, y, { size: 24, weight: 500, color: T.faint });
      y += 56;
      continue;
    }
    group.heroes.forEach(({ hero, outcome }, index) => {
      const col = index % 4;
      const row = Math.floor(index / 4);
      const x = PAD + col * (itemW + gapX);
      const iy = y + row * (72 + gapY);
      drawAvatar(ctx, hero, x, iy, 54, images, 15);
      const name = fitText(ctx, hero.name, itemW - 66, 600, 25);
      drawText(ctx, name, x + 64, iy + 1, { size: 25, weight: 600, color: T.text });
      let statusColor = T.faint;
      let status = "未选";
      if (outcome) {
        status = outcome.label;
        if (outcome.kind === "pick") statusColor = SIDE[outcome.side].main;
        else statusColor = outcome.side === "radiant" ? SIDE.radiant.dim : SIDE.dire.dim;
      }
      drawText(ctx, status, x + 64, iy + 33, { size: 20, weight: 600, color: statusColor });
    });
    y += Math.ceil(group.heroes.length / 4) * (72 + gapY) + 16;
  }
  return y + 2;
}

function drawTimeline(ctx, y, state) {
  y = sectionHeading(ctx, "完整 Ban / Pick 过程", y, "4 Ban · 10 Pick · 10 个决策回合");
  for (const action of state.actions) {
    const step = state.steps?.[action.turn];
    const label = step?.label || action.label || "";
    const color = SIDE[action.side].main;
    let cy = y + 2;
    drawText(ctx, String(action.turn + 1).padStart(2, "0"), PAD + 2, cy + 5, { size: 23, weight: 800, color: T.faint });
    drawText(ctx, label, PAD + 58, cy, { size: 29, weight: 800, color });
    let badgeX = PAD + 58 + measureText(ctx, label, 800, 29) + 16;
    if (action.actor === "ai") {
      drawBadge(ctx, action.source === "fallback" ? "AI · 备用策略" : actorLabel(action), badgeX, cy + 1, T.gold, 19);
    } else if (action.actor === "timeout") {
      drawBadge(ctx, "超时自动", badgeX, cy + 1, T.muted, 19);
    }
    cy += 44;

    const textX = PAD + 58;
    const textW = CW - 58;
    if (action.comments?.filter(Boolean).length) {
      action.heroIds.forEach((id, index) => {
        const hero = HERO_BY_ID[id];
        const comment = action.comments[index] || "";
        const line = comment ? `${hero.name}｜${comment}` : hero.name;
        const lines = wrapText(ctx, line, textW, 500, 27);
        for (const text of lines) {
          drawText(ctx, text, textX, cy, { size: 27, weight: 500, color: action.comments[index] ? T.text : T.muted });
          cy += 41;
        }
        if (!comment) cy += 2;
      });
    } else {
      const names = action.heroIds.map((id) => HERO_BY_ID[id]?.name || id).join("  /  ");
      for (const text of wrapText(ctx, names, textW, 600, 28)) {
        drawText(ctx, text, textX, cy, { size: 28, weight: 600, color: T.text });
        cy += 42;
      }
    }
    cy += 12;
    ctx.fillStyle = "rgba(255,255,255,0.07)";
    ctx.fillRect(PAD + 58, cy, CW - 58, 1.5);
    y = cy + 20;
  }
  return y + 4;
}

function drawScorecards(ctx, y, state, review) {
  y = sectionHeading(ctx, "五维评分", y, "每项 10 分 · 满分 50");
  const gap = 22;
  const cardW = (CW - gap) / 2;
  const cardH = 428;
  ["radiant", "dire"].forEach((side, index) => {
    const x = PAD + index * (cardW + gap);
    const card = review.scores[side];
    const color = SIDE[side].main;
    fillRound(ctx, x, y, cardW, cardH, 28, T.panelSoft);
    strokeRound(ctx, x, y, cardW, cardH, 28, hexToRgba(color, 0.30), 2);
    const topGlow = ctx.createLinearGradient(x, y, x, y + 150);
    topGlow.addColorStop(0, hexToRgba(color, 0.12));
    topGlow.addColorStop(1, hexToRgba(color, 0));
    fillRound(ctx, x, y, cardW, 156, 28, topGlow);

    drawText(ctx, SIDE_LABEL[side], x + 28, y + 24, { size: 32, weight: 800, color });
    drawText(ctx, SIDE_EN[side], x + 29, y + 66, { size: 17, weight: 800, color: T.faint });
    drawText(ctx, String(card.total), x + cardW - 28, y + 14, { size: 70, weight: 900, color: T.text, align: "right" });
    drawText(ctx, "总分 / 50", x + cardW - 28, y + 86, { size: 20, weight: 600, color: T.muted, align: "right" });

    const rowStart = y + 122;
    DIMENSIONS.forEach((dim, i) => {
      const ry = rowStart + i * 57;
      const value = card[dim.key];
      drawText(ctx, dim.label, x + 28, ry, { size: 25, weight: 500, color: T.muted });
      drawText(ctx, String(value), x + cardW - 28, ry - 2, { size: 28, weight: 800, color: T.text, align: "right" });
      const bx = x + 28;
      const by = ry + 34;
      const bw = cardW - 56;
      fillRound(ctx, bx, by, bw, 8, 4, "rgba(255,255,255,0.08)");
      if (value > 0) {
        const fill = ctx.createLinearGradient(bx, 0, bx + bw * (value / 10), 0);
        fill.addColorStop(0, hexToRgba(color, 0.55));
        fill.addColorStop(1, color);
        fillRound(ctx, bx, by, Math.max(8, bw * (value / 10)), 8, 4, fill);
      }
    });
  });
  return y + cardH + 40;
}

function drawFactors(ctx, y, review) {
  y = sectionHeading(ctx, "核心胜负手", y, "AI 教练划重点");
  const padX = 30;
  const padY = 24;
  const textX = PAD + padX + 52;
  const textW = CW - padX * 2 - 52;
  const blocks = review.keyFactors.map((factor) => wrapText(ctx, factor, textW, 500, 28));
  const innerH = blocks.reduce((sum, lines) => sum + lines.length * 42 + 18, 0) - 18;
  const boxH = innerH + padY * 2;
  fillRound(ctx, PAD, y, CW, boxH, 28, T.panelSoft);
  strokeRound(ctx, PAD, y, CW, boxH, 28, "rgba(255,255,255,0.09)", 2);
  let cy = y + padY;
  blocks.forEach((lines, index) => {
    const cx = PAD + padX + 20;
    ctx.beginPath();
    ctx.arc(cx, cy + 18, 19, 0, Math.PI * 2);
    ctx.fillStyle = "rgba(242,198,109,0.15)";
    ctx.fill();
    ctx.strokeStyle = "rgba(242,198,109,0.45)";
    ctx.lineWidth = 2;
    ctx.stroke();
    drawText(ctx, String(index + 1), cx, cy + 18, { size: 22, weight: 800, color: T.gold, align: "center", baseline: "middle" });
    for (const line of lines) {
      drawText(ctx, line, textX, cy, { size: 28, weight: 500, color: T.text });
      cy += 42;
    }
    cy += 18;
  });
  return y + boxH + 40;
}

function drawSummary(ctx, y, review) {
  y = sectionHeading(ctx, "一句话总结", y, "教练结语");
  const textSize = 33;
  const lineH = 50;
  const textX = PAD + 38;
  const textW = CW - 76;
  const lines = wrapText(ctx, `“${review.summary}”`, textW, 600, textSize);
  const boxH = lines.length * lineH + 64;
  const g = ctx.createLinearGradient(PAD, y, W - PAD, y + boxH);
  g.addColorStop(0, "rgba(242,198,109,0.15)");
  g.addColorStop(0.55, "rgba(242,198,109,0.06)");
  g.addColorStop(1, "rgba(255,255,255,0.035)");
  fillRound(ctx, PAD, y, CW, boxH, 28, g);
  strokeRound(ctx, PAD, y, CW, boxH, 28, "rgba(242,198,109,0.32)", 2);
  fillRound(ctx, PAD + 18, y + 20, 5, boxH - 40, 2.5, T.gold);
  let cy = y + 31;
  for (const line of lines) {
    drawText(ctx, line, textX, cy, { size: textSize, weight: 600, color: "#fff2d2" });
    cy += lineH;
  }
  return y + boxH + 36;
}

function drawFooter(ctx, y, state) {
  ctx.fillStyle = T.line;
  ctx.fillRect(PAD, y, CW, 2);
  y += 26;
  drawText(ctx, "遗产征召  ·  LEGACY DRAFT", PAD, y, { size: 25, weight: 800, color: T.gold });
  drawText(ctx, "DotA Allstars 6.83d  ·  28 人完全随机池", W - PAD, y + 3, { size: 21, weight: 500, color: T.faint, align: "right" });
  drawText(ctx, "非官方粉丝作品 · 仅供娱乐 · 英雄与游戏素材版权归原权利人所有", PAD, y + 42, { size: 19, weight: 500, color: T.faint });
  return y + 96;
}

function loadImage(src) {
  return new Promise((resolve) => {
    try {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => resolve(null);
      img.src = src;
    } catch {
      resolve(null);
    }
  });
}

/** Build the full long-image report. Returns { dataUrl, width, height }. */
export async function generateReportCard(state) {
  const review = state.review;
  if (!review) throw new Error("复盘尚未生成，暂时不能生成战报卡片");
  if (document.fonts?.ready) {
    try {
      await document.fonts.ready;
    } catch {
      // system fonts are fine
    }
  }
  const images = new Map();
  await Promise.all(
    state.pool.map(async (id) => {
      const hero = HERO_BY_ID[id];
      if (!hero) return;
      const img = await loadImage(hero.avatar);
      if (img) images.set(id, img);
    }),
  );

  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H_MAX;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("当前设备不支持 Canvas 绘图");

  drawBackground(ctx, state);
  let y = drawHeader(ctx, state);
  y = drawVerdict(ctx, y, state, review);
  y = drawLineups(ctx, y, state, images);
  y = drawPool(ctx, y, state, images);
  y = drawTimeline(ctx, y, state);
  y = drawScorecards(ctx, y, state, review);
  y = drawFactors(ctx, y, review);
  y = drawSummary(ctx, y, review);
  y = drawFooter(ctx, y, state);
  const finalHeight = Math.min(H_MAX, Math.ceil(y));

  const out = document.createElement("canvas");
  out.width = W;
  out.height = finalHeight;
  const octx = out.getContext("2d");
  octx.fillStyle = "#070c15";
  octx.fillRect(0, 0, W, finalHeight);
  octx.drawImage(canvas, 0, 0, W, finalHeight, 0, 0, W, finalHeight);
  const dataUrl = out.toDataURL("image/jpeg", 0.93);
  return { dataUrl, width: W, height: finalHeight };
}
