// Local-only OpenAI-compatible mock for trying the UI without an API key.
// Run: node scripts/mock-llm.mjs   (listens on http://127.0.0.1:8789/v1)
// Then point .dev.vars at it: LLM_BASE_URL=http://127.0.0.1:8789/v1, LLM_ALLOW_NO_KEY=true,
// LLM_JSON_MODE=off, LLM_ATTEMPTS=1.
// It deliberately uses simple rules, NOT a real model. Never deploy this file as a Worker.
import http from "node:http";

const PORT = Number(process.env.MOCK_LLM_PORT || 8789);
const HOST = "127.0.0.1";

const REVIEW_SCORES = {
  radiant: { lane: 7, midgame: 6, teamfight: 7, lategame: 8, draft: 7 },
  dire: { lane: 8, midgame: 7, teamfight: 8, lategame: 7, draft: 8 },
};

function parseUserData(body) {
  const messages = body.messages || [];
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const content = messages[i].content || "";
    const start = content.indexOf("{");
    if (start >= 0) {
      try {
        return JSON.parse(content.slice(start));
      } catch {
        // try an earlier message
      }
    }
  }
  return null;
}

function decisionFor(data) {
  if (!data || !Array.isArray(data.availableHeroes)) return null;
  const count = Number(data.chooseCount) || 1;
  const available = data.availableHeroes;
  // Small bit of sense: prioritise classic initiators / team-fight heroes when choosing.
  const priority = ["团控", "先手", "反手", "推进", "清线", "治疗", "后期"];
  const ranked = [...available].sort((a, b) => {
    const score = (hero) => (hero.tags || []).reduce((n, tag) => n + (priority.includes(tag) ? priority.length - priority.indexOf(tag) : 0), 0);
    return score(b) - score(a);
  });
  const picks = ranked.slice(0, count);
  const side = data.yourSide || "己方";
  return {
    heroIds: picks.map((h) => h.id),
    comments: picks.map((hero, i) => {
      const tag = (hero.tags || []).slice(0, 2).join("、") || "阵容";
      if (data.phase === "Ban") return `先按掉${hero.name}，别让${side}拿到${tag}的节奏。`;
      return `${i === 0 ? "补一手" : "再拿"}${hero.name}，${tag}正好补上阵容短板。`;
    }),
  };
}

function reviewFor(data) {
  return {
    scores: REVIEW_SCORES,
    winrate: { direMin: 55, direMax: 59 },
    keyFactors: [
      "天灾的团战先手链更完整，中期接团更容易先秒掉近卫的核心。",
      "近卫后期物理输出上限更高，需要把比赛拖到 35 分钟以后。",
      "BP 阶段天灾拆掉了两个关键摇摆位，近卫的阵容容错被压缩。",
    ],
    summary: "天灾的中期节奏与团战配合更稳定，略占上风；近卫需要靠后期上限翻盘。",
  };
}

const server = http.createServer((req, res) => {
  if (req.method !== "POST") {
    res.writeHead(404, { "content-type": "application/json" });
    res.end(JSON.stringify({ error: "mock only supports POST" }));
    return;
  }
  let raw = "";
  req.setEncoding("utf8");
  req.on("data", (chunk) => { raw += chunk; });
  req.on("end", () => {
    let body;
    try {
      body = JSON.parse(raw);
    } catch {
      res.writeHead(400, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: "invalid json" }));
      return;
    }
    const system = body.messages?.[0]?.content || "";
    const isReview = system.includes("终局复盘");
    const data = parseUserData(body);
    const content = isReview ? reviewFor(data) : decisionFor(data);
    if (!content) {
      res.writeHead(400, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: "could not understand prompt" }));
      return;
    }
    console.log(`[mock-llm] ${isReview ? "review" : "decision"} →`, isReview ? "scorecard" : content.comments.join(" | "));
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({
      id: "mock-chatcmpl",
      object: "chat.completion",
      model: body.model || "mock-coach",
      choices: [{ index: 0, message: { role: "assistant", content: JSON.stringify(content) }, finish_reason: "stop" }],
      usage: { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 },
    }));
  });
});

server.listen(PORT, HOST, () => {
  console.log(`[mock-llm] OpenAI-compatible mock listening on http://${HOST}:${PORT}/v1/chat/completions`);
});
