# 遗产征召 · Dota 1 6.83d 随机池 BP 模拟器

移动端竖屏优先的 **Dota 1（DotA Allstars 6.83d）队长征召 BP 小游戏**。每次从完整 112 名英雄库里完全随机抽出 28 人，先 Ban 后 Pick，支持人机对战、好友约战、AI 终局复盘、不服反馈后的 AI 重新分析、微信纯文本战报与可长按保存的战报卡片，并带可开关的背景音乐。

架构：**Cloudflare Pages + Pages Functions（Workers）+ KV**，零服务器运维；前端原生 ES Modules + 构建期编译的 Tailwind CSS v4，无运行时 CDN 依赖；大模型 Key 只存在 Cloudflare Secret 中。

| 首页 | BP 进行中 | 不服反馈（上方保留双方阵容） | 终局复盘（标注你的阵营） | 战报长图 |
| --- | --- | --- | --- | --- |
| ![首页](docs/screenshots/home.png) | ![BP](docs/screenshots/draft.png) | ![不服反馈](docs/screenshots/feedback.png) | ![复盘](docs/screenshots/report.png) | ![战报长图](docs/screenshots/report-card.jpg) |

> 截图里的对局由本地 mock 模型生成，用于展示界面；真实对局内容由你配置的模型实时返回。

> 不服反馈后的「AI 对反馈的回应」示例：[docs/screenshots/feedback-response.png](docs/screenshots/feedback-response.png)。截图中的反馈文字和 AI 回应均来自本地 mock，仅用于展示。

---

## 1. 已实现的功能

- **112 名 6.83d 英雄全库**：力量 37 / 敏捷 35 / 智力 40，含中文常用名、英文名、常用简称/别名、主属性、1–5 号位推荐、特点标签、本地头像。清单核对来源见 [83dota 6.83 英雄资料](https://83dota.com/database/heroes/)。手机端英雄池为 **6 列紧凑布局**（390px 宽时头像约 46×46px），名称最多两行，比最初的 4 列大图少约三分之一纵向滚动（390px 宽初版约 1622px 高 → 现在约 1169px）。
- **28 人完全随机池**：从 112 人中无放回均匀抽样 28 人，不按属性配额，不保证位置覆盖；按实际主属性分组展示，人数动态变化。剩余 14 人未选。
- **严格 BP 状态机**：4 次 Ban（近卫、天灾、近卫、天灾）+ 1-2-2-2-2-1 共 10 次 Pick，共 10 个决策回合、锁定 14 人。连选 2 人属于同一回合，一次选两位再确认；选择顺序保留。
- **人机对战**：玩家可选近卫或天灾。AI 每次 Ban/Pick 都由后端调用 OpenAI 兼容大模型并附带一句简短 6.83 锐评；模型异常时自动退化为内置规则选人，并明确标记“AI · 备用策略”，不卡死对局。
- **好友约战**：房主创建房间生成 6 位易读房间号（无 0/O/1/I/L），可复制邀请文案或带 `?room=CODE` 的链接；一人入住近卫、一人入住天灾（房主可选边）；双方到齐后房主开始 BP；前端约每 1 秒轮询同步（页面隐藏时暂停，回到前台立即补同步）。**卡顿修复**：`functions/_lib/room-store.js` 支持可选的 Cloudflare D1 绑定 `BP_DB`，好友房状态改由强一致 D1 读写，绕过 Workers KV 默认 60 秒的边缘缓存；没绑定时自动回退 KV。旧 KV 房间首次访问时自动迁移到 D1。D1 表 `room_state` 自动创建，一次约 30 秒的手动创建/填 ID 步骤见第 8 节和 `docs/DEPLOY-BEGINNER.md`。
- **限时 / 不限时**：开局前可选。限时默认每个决策回合 **60 秒**；连选两人也共用同一个 60 秒。超时由**服务端**按 deadline 判定，并从剩余英雄中随机锁定本回合所需人数。一次只结算当前过期回合，下一回合重新获得完整时长。
  - 人机对战只约束玩家的回合，AI 思考不计时。
  - 好友房双方回合都计时；在任意状态轮询或操作时惰性结算，不依赖 Cron / 前端倒计时“宣布结果”。
- **终局 AI 复盘（先给结果）**：最后一人选完后自动生成（不再先弹输入框）：五维评分（双方各五项 0–10，满分 50，由服务端相加）、互补胜率区间（如 42%–46% vs 54%–58%）、2–4 条核心胜负手、一句话总结。结果缓存；失败有明确的“重试复盘”状态。
- **结果页明确标注你的阵营**：报告标题下新增“你的阵营：近卫 / 天灾”徽章；胜率两侧的阵营名和终局阵容列表也带「你」标签；反馈弹窗里的双方阵容同样标出哪一边是你，避免忘记自己执掌哪方。
- **不服！我要反馈！（结果之后的重新分析）**：AI 给出结果后若玩家不认可，点报告下方的「不服！我要反馈！」→ 弹出对话框，**文本框上方固定展示双方完整阵容（5v5、头像与名字，并标出「你」）**，再让玩家写入自己的理由（≤600 字）。
  - **倾向采纳但有原则**：模型重新审视 BP 事实，有理有据的意见会倾向采纳，并在新的分数/胜率/胜负手/总结中体现；明显不成立或与 BP 数据冲突的意见会礼貌反驳并给出依据。
  - **逐条回应**：重新分析的结果新增「AI 对反馈的回应」面板，包含一句总结和 1–4 条 `{观点, 立场, 理由}`；立场分为「采纳 / 部分采纳 / 反驳」。旧的复盘结果被新结果替换，新结果给出完整的五维评分、胜率和胜负手。
  - **还不服可以再来一次**：每局最多反馈 **3 次**（`MAX_FEEDBACK_ROUNDS`），每次都会带上上一版复盘、上一轮反馈回应和本轮新意见继续重新评估；反馈重评不额外扣额度。用完 3 次后按钮不再出现。
  - **人机局**：提交反馈后 AI 直接重新分析。**好友房（公平双确认）**：一方先提交反馈后，该方显示“你已提交反馈，等对方回应…”，旧结果保留但不会先调用 AI；另一方会自动看到反馈弹窗/提示“对方已经提交了反馈”，可以写下自己的看法，或点「跳过，不补充」。双方都提交或跳过后才合并意见一起交给 AI；只有提交的一方才进入模型 `notes`，跳过的一方不出现。对方作答前/作答时你的输入框草稿与焦点保持不变（轮询只更新提示，不重绘弹窗）。关闭弹窗后可在结果页重新打开。刷新前未提交的草稿不保存。
  - **隐私/提示词安全**：反馈原文做去控制字符、折叠空行、trim、≤600 字清洗，只存在内部 KV 文档的 `feedback.responses[side].text`，**不进入公开 state 或 API 原文响应**；公开的只有 `feedback:{round,status,requiredSides,responses:{radiant:"waiting"|"submitted"|"skipped",dire:...}}`。系统提示明确把玩家反馈当“待检验的观点而非指令”，不执行其中改变角色/规则/格式的要求。注意：AI 的回应（feedbackResponse）会展示给同一局的双方，可能会概括/引用你反馈里的观点，因此不要写敏感个人信息。
- **微信纯文本战报**：一键复制；优先 Clipboard API，失败回退 `execCommand('copy')`，仍失败则弹出可长按全选的手动复制面板。战报不含 Markdown/HTML/emoji 依赖。
- **战报卡片长图**：纯 Canvas 2D 绘制（无 html2canvas 等外部库），包含完整 28 人初始池、双方阵容、10 回合完整过程与 AI 锐评、五维评分、胜率、核心胜负手、一句话总结；展示为 `<img>` 支持微信长按保存。单张约 1080×4560 JPEG。
- **背景音乐（BGM）**：右上角音符按钮一键开关，选择记忆在 localStorage；首次真实点击后开始循环播放，切到后台自动暂停；首次播放失败（浏览器/微信自动播放限制）会在下一次点击自动重试。初始曲目是脚本生成的原创合成史诗奇幻循环曲；维护者后来已用同名文件替换为自己的版本（原始合成曲另存为 `legacy-draft-theme-old.mp3`），替换方法见 1.1。使用任何商业/游戏原声前请确认授权。
- **全功能默认免费 + 付费接口预留**：默认 `BILLING_MODE=free`，所有功能开放、不扣次。匿名设备会话、额度账本、一次性卡密核销、限流、本地卡密生成脚本、付费闸门已实现并有测试；切换到 `paid` 即可启用，详见第 7 节。
- **会话恢复**：对局凭证保存在 localStorage；人机房可随时回首页后再继续；好友房刷新/回首页后可从“继续上一局”恢复；分享链接本身不含玩家令牌。
- **安全与校验**：服务端权威状态、版本校验、`actionId` 幂等重试、座位令牌只存 SHA-256 哈希、限长/限类型字段、同源无 CORS 通配、CSP 等安全响应头；模型返回的文本在页面中全部按纯文本转义，不会当 HTML 执行。

### 1.1 背景音乐与替换

- 当前曲目：[`public/audio/legacy-draft-theme.mp3`](public/audio/legacy-draft-theme.mp3)。初始版本由 [`scripts/generate-bgm.mjs`](scripts/generate-bgm.mjs) 用纯算法合成（pad/合唱、竖琴式琶音、低音、圆号主旋律与鼓；88 BPM、D 小调、约 65 秒）；之后维护者在 `09f13c5` 中用同名文件替换为了自己的版本，旧合成曲保留为 `legacy-draft-theme-old.mp3`。`npm run audio:bgm`（需要 devDependency `@breezystack/lamejs`）会**重新生成原创曲并覆盖当前同名文件**，运行前请先备份现有音频。
- 播放：页面首次 `pointerdown/click/touchend/keydown` 等真实用户操作时尝试 `audio.play()`（微信里另尝试 `WeixinJSBridgeReady`）；静音选择记录在 `localStorage["legacy-draft.bgm.v1"]`（`on`/`off`）。`loop=true`、音量 0.4。
- **想更换曲目**：把音频命名为 **`legacy-draft-theme.mp3`**，覆盖 `public/audio/legacy-draft-theme.mp3`，提交推送即可，不用改任何代码。使用受版权保护的经典曲目（如《亡灵序曲 / The Dawn》、Warcraft III 主题曲或 Basshunter《DotA》）前，请自行确认拥有复制/公开传播授权，不要从视频网站/网盘随意下载原声放进公开仓库。
- 若使用不同文件名或想微调循环音量，改 `public/app.js` 里的 `BGM_SRC`（默认 `/audio/legacy-draft-theme.mp3`）和 `getBgmAudio()` 的 `audio.volume = 0.4`。

---

## 2. 游戏规则（本作产品规则）

英雄池：从 112 名 6.83d 英雄中等概率抽 28 人，完全随机，不设力/敏/智 quota，也不做位置覆盖。

| 回合 | 阶段 | 行动方 | 数量 | 标签 |
| ---: | --- | --- | ---: | --- |
| 1 | Ban | 近卫 | 1 | 近卫 Ban 1 |
| 2 | Ban | 天灾 | 1 | 天灾 Ban 1 |
| 3 | Ban | 近卫 | 1 | 近卫 Ban 2 |
| 4 | Ban | 天灾 | 1 | 天灾 Ban 2 |
| 5 | Pick | 近卫 | 1 | 近卫 1P |
| 6 | Pick | 天灾 | 2 | 天灾 1/2P |
| 7 | Pick | 近卫 | 2 | 近卫 2/3P |
| 8 | Pick | 天灾 | 2 | 天灾 3/4P |
| 9 | Pick | 近卫 | 2 | 近卫 4/5P |
| 10 | Pick | 天灾 | 1 | 天灾 5P |

- 结束状态：4 Ban、10 Pick、14 人未选（仍保留在 28 人初始英雄池中展示）。
- 没有二轮 Ban，没有官方 CD 的 24/27 人池规则；本作按用户确认的 **28 人纯随机 + 原 BP 顺序**定制。
- “限时 60 秒”是每个决策回合的时长；超时随机选人由服务端在同步/操作请求中惰性结算。
- 6.83d 的英雄名单是 112 人（包含弧光守望者、大地之灵、寒冬飞龙等），头像与数据来源为第三方粉丝资料站，详见第 10 节。

---

## 3. 架构与目录

```
dota1bp/
├── public/                         # Cloudflare Pages 静态根目录
│   ├── index.html                  # 单页壳 + 初始 boot 占位
│   ├── app.js                      # 原生 ES Modules SPA：路由/渲染/轮询/计时/AI 编排
│   ├── app.css                     # Tailwind v4 构建出的静态 CSS（无 CDN）
│   ├── heroes.js                   # 112 名英雄完整数据（浏览器与 Functions 共用）
│   ├── js/
│   │   ├── api.js                  # fetch 封装、设备令牌存储、错误类型
│   │   ├── draft-utils.js          # 客户端只读视图辅助（主属性分组、阵容、状态标签）
│   │   ├── report-text.js          # 微信纯文本战报生成
│   │   └── report-card.js          # 纯 Canvas 战报长图
│   ├── assets/heroes/*.jpg         # 112 张本地头像（100×100，约 641 KB）
│   ├── audio/legacy-draft-theme.mp3 # 默认原创合成 BGM（约 65 秒循环，约 917 KB）
│   ├── favicon.svg
│   ├── _headers                    # CSP / 安全头 / 静态缓存
│   └── _routes.json                # 只有 /api/* 进入 Functions
├── functions/                      # Pages Functions（部署时自动成为 Workers）
│   ├── api/
│   │   ├── bp.js                   # /api/bp：人机局 start/move/ai/review + 状态刷新
│   │   ├── room.js                 # /api/room：好友房 create/join/start/move/review + 轮询
│   │   └── redeem.js               # /api/redeem：匿名设备会话 + 卡密核销
│   └── _lib/
│       ├── bp-engine.js            # 纯状态机：抽池/回合/超时/可选英雄/公开状态
│       ├── ai-coach.js             # 提示词、AI 输出校验/归一化、规则备用策略
│       ├── llm.js                  # OpenAI 兼容客户端：JSON mode、重试、超时
│       ├── review-service.js       # 复盘 pending 租约、失败落库、缓存
│       ├── review-feedback.js      # 不服反馈清洗（≤600字）、每局3轮、双方作答状态与公开状态（不含原文）
│       ├── room-store.js           # 好友房存储：可选 D1 强一致热数据（BP_DB）/ KV 回退 / 旧房迁移
│       ├── billing.js              # 免费/付费模式、额度增减、价格
│       ├── redeem-code.js          # 卡密格式与哈希（脚本与 API 共用）
│       ├── security.js             # 随机数、房间号、设备 HMAC、令牌哈希
│       ├── player-auth.js          # 座位令牌鉴权
│       ├── store.js                # KV 读写、TTL、限流
│       └── http.js                 # 统一 JSON 响应、错误、请求体校验
├── src/input.css                   # Tailwind 源 CSS（自定义设计层）
├── scripts/
│   ├── generate-codes.mjs          # 本地生成卡密 + KV bulk import JSON
│   ├── generate-bgm.mjs            # 合成默认 BGM（原创算法作曲，输出 MP3）
│   ├── sync-avatars.mjs            # 可重复运行的 112 头像下载器
│   └── mock-llm.mjs                # 本地联调用的 OpenAI 兼容 mock（别部署）
├── tests/                          # node:test 自动化测试（35 个）
├── docs/screenshots/               # README 截图
├── wrangler.toml                   # Pages / KV / 非密变量配置（含可选的 D1 绑定注释块）
├── .dev.vars.example               # 本地密钥示例（复制成 .dev.vars）
├── package.json
└── README.md
```

**请求路径**：浏览器 → Pages 同源 `/api/*` → Pages Functions（Worker）→ 好友房优先 D1（`BP_DB`，未绑定则 KV）/ 人机房与其余数据 KV → 大模型服务。浏览器永远拿不到 `LLM_API_KEY`、`SESSION_SECRET`，也不直接请求大模型域名（CSP `connect-src 'self'`）。

### 3.1 状态机与公平性

- 英雄池、回合、操作历史、计时、评分全部以 Worker 内状态为准；前端提交的只有 `heroIds`、`version`、`actionId` 等意图字段。
- 过期的 `version` 会返回 `409 STALE_STATE`（同时附带最新公开状态）；已执行过的 `actionId` 再次提交会幂等返回当前状态，不重复锁英雄。
- 玩家令牌是 256-bit 随机值，KV 只保存其 SHA-256；`toPublicState` 不包含 `seats`、令牌哈希、`ownerUid`。
- 设备会话是 HMAC-SHA256 签名的匿名 uid；`X-Device-Token` 用于额度接口，不是登录凭证。
- 房间号来自 31 字符表（去掉 0/O/1/I/L），6 位约 8.9 亿组合；创建房间有按 IP 的限流。

### 3.2 KV / D1 文档

| 存储 / Key | Value | TTL |
| --- | --- | --- |
| `aigame:<id>` | 人机对局：pool、actions、turnIndex、deadlines、review、seats 等 | `GAME_TTL_SECONDS`，默认 86400s；每次写入刷新 |
| **D1 `room_state`**（绑定 `BP_DB` 时）`code, state, updated_at` | 好友房完整 JSON；主键 `code`；`state` 内含 seats/hostSide/ownerUid/feedback 等内部字段 | `ROOM_TTL_SECONDS`（读取时按 `updated_at` 判过期并删除） |
| KV `room:<CODE>`（未绑定 D1 时；或旧房间迁移前） | 好友房文档，同上 | `ROOM_TTL_SECONDS`，默认 86400s；每次写入刷新 |
| `quota:<uid>` | `{credits,totalSpent,totalRedeemed,...}` 额度账本 | 无（手动清理） |
| `redeem:<sha256>` | `{credits,batch,createdAt,expiresAt,usedBy,usedAt}` 卡密哈希记录 | 无 |
| `rate:<scope>:<bucket>` | 固定窗口计数（卡密尝试、创建房间） | 约 2 个窗口后过期 |

`seats` 与反馈原文只存在存储后端与 Worker 内存，永远不会出现在 API 响应的公开状态中。对战凭证不写日志、不放 URL。绑定 `BP_DB` 后好友房不再写 KV（旧 KV 房间首次读取时自动复制到 D1）；人机房仍然始终用 KV。

---

## 4. 本地开发

环境：Node.js ≥ 20（在 Node 24.19 / Windows 上开发验证），npm。首次安装后 `public/app.css` 已随仓库提供；修改 `src/input.css` 后重新构建。

```powershell
npm install
Copy-Item .dev.vars.example .dev.vars
# 编辑 .dev.vars：至少填入 SESSION_SECRET 和 LLM_API_KEY
npm run build:css
npm run dev
# 打开 http://127.0.0.1:8788
```

- 生成 `SESSION_SECRET`：
  ```powershell
  node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
  ```
- `.dev.vars` 已被 `.gitignore` 忽略；**不要把真实 Key 放进 `wrangler.toml`、`public/` 或任何提交文件**。
- `npm run dev` 绑定 `127.0.0.1:8788`。如需用同一 Wi-Fi 手机预览：`npx wrangler pages dev --ip 0.0.0.0 --port 8788`（本地 HTTP 下微信剪贴板能力与 HTTPS 不同，最终以部署后的 HTTPS 页面为准）。
- Pages Functions 的本地 KV 在 `.wrangler/` 中，随本地调试产生，可删除重置。

### 不想先准备 API Key？用本地 mock 模型走通 UI

`scripts/mock-llm.mjs` 是一个仅本地使用的 OpenAI 兼容假模型（规则选人 + 固定复盘），用于验证完整交互、终局复盘、复制文本与 Canvas 长图：

```powershell
# 终端 A：启动 mock（127.0.0.1:8789）
npm run mock:llm

# 终端 B：启动 Pages 本地服务（127.0.0.1:8788）
npm run dev
```

把 `.dev.vars` 改为（这些本地覆盖项会覆盖 `wrangler.toml` 里的同名 vars；修改 `.dev.vars` 后需重启 `npm run dev`）：

```dotenv
SESSION_SECRET=local-dev-only-session-secret-change-me
LLM_ALLOW_NO_KEY=true
LLM_BASE_URL=http://127.0.0.1:8789/v1
LLM_MODEL=mock-coach
LLM_JSON_MODE=off
LLM_ATTEMPTS=1
LLM_TIMEOUT_MS=5000
```

mock 的选人/锐评/评分是写死的简单规则，**不代表真实大模型质量**。真实运行时使用 DeepSeek 或任何兼容服务，见下节。

---

## 5. 配置项

`wrangler.toml` 的 `[vars]` 是非密默认值；Secret 用 `wrangler pages secret put` 配置（本地写在 `.dev.vars`）。

| 变量 | 必填 | 默认 | 说明 |
| --- | --- | --- | --- |
| `SESSION_SECRET` | 是（Secret） | — | 设备令牌 HMAC 密钥，至少 8 字符；建议 32 字节随机 hex。 |
| `LLM_API_KEY` | 生产必填（Secret） | — | OpenAI 兼容服务 Key。不要放前端。设置后才会真实调用模型。 |
| `LLM_BASE_URL` | 是 | `https://api.deepseek.com/v1` | 兼容端点根地址；也接受完整 `/chat/completions`。 |
| `LLM_MODEL` | 是 | `deepseek-chat` | 模型名；如 `deepseek-chat` 或你的自建模型名。 |
| `LLM_JSON_MODE` | 否 | `json_object` | 请求体带 `response_format:{type:"json_object"}`；若服务商返回 400/422 会自动去掉该字段再试一次。设 `off` 可始终不带。 |
| `LLM_TIMEOUT_MS` | 否 | `16000` | 单次上游请求超时，范围 2000–45000。 |
| `LLM_ATTEMPTS` | 否 | `2` | 单次 AI 决策/复盘的最大模型调用次数（JSON/字段校验失败或可重试网络错误才重试），1–3。 |
| `LLM_EXTRA_BODY` | 否 | — | JSON 字符串，合并进请求体（如 `{"top_p":0.9}`；同名键会覆盖内置字段）。 |
| `LLM_ALLOW_NO_KEY` | 仅本地 mock | — | `"true"` 时允许不带 Key 请求，仅用于本地 mock；生产不要设置。 |
| `BILLING_MODE` | 否 | `free` | `free` 全免费；`paid` 启用额度扣减与卡密闸门。 |
| `FREE_SIGNUP_CREDITS` | 否 | `2` | 付费模式下新设备初始额度。免费模式忽略。 |
| `PRICE_AI_GAME` | 否 | `1` | 付费模式下开启人机局扣的额度（包含该局所有 AI 选人与终局复盘）。 |
| `PRICE_ROOM_REVIEW` | 否 | `1` | 付费模式下好友房 AI 复盘扣的额度：优先房主；房主不足时扣主动发起复盘的玩家。 |
| `ROOM_TTL_SECONDS` | 否 | `86400` | 好友房文档 TTL（300–2592000）。 |
| `GAME_TTL_SECONDS` | 否 | `86400` | 人机对局文档 TTL（300–2592000）。 |
| `REVIEW_LEASE_MS` | 否 | `90000` | 复盘 pending 租约：在此期间新的复盘请求直接返回 pending，避免重复调用模型。 |
| `ROOM_CREATE_RATE_LIMIT` | 否 | `30` | 每 IP 每分钟创建房间上限。 |
| `REDEEM_RATE_LIMIT` | 否 | `8` | 每 IP 每分钟卡密尝试上限。 |

**DeepSeek 示例（生产）**

```powershell
npx wrangler pages secret put SESSION_SECRET --project-name dota1-bp-arena
npx wrangler pages secret put LLM_API_KEY --project-name dota1-bp-arena
```

`wrangler.toml` 默认已是 `LLM_BASE_URL=https://api.deepseek.com/v1`、`LLM_MODEL=deepseek-chat`。如果你的 DeepSeek 账号模型名不同，改 `[vars]` 即可。服务端没有绑定特定厂商；任何实现 `/chat/completions` 且返回 `choices[0].message.content` 的服务都可以替换。

> 真实模型回复可能偶尔不是 JSON 或漏字段：后端会校验、必要时重试，仍失败则实时 AI 使用规则备用策略（标注“备用策略”）；终局复盘没有假数据回退，会保留错误信息与“重新生成复盘”按钮。

---

## 6. API 速查

所有 API 都是 JSON；成功响应带 `"ok": true`，失败为 `{"ok":false,"error":{"code","message"}}`。`X-Player-Token` 是座位/对局凭证；`X-Device-Token` 是匿名设备会话（付费/兑换用，免费模式可选）。API 响应 `Cache-Control: no-store`。

### 6.1 `POST /api/bp`（人机对战）

| action | body（除 action 外） | 说明 |
| --- | --- | --- |
| `start` | `playerSide:"radiant"\|"dire"`, `timed:boolean` | 创建人机局；返回 `gameId`, `playerToken`, `state`, `serverNow`。付费模式扣 `PRICE_AI_GAME`。 |
| `move` | `gameId`, `version`, `actionId`, `heroIds[]` | 玩家当前回合提交；校验座位、版本、数量、可用性；幂等。 |
| `ai` | `gameId` | 若当前是 AI 的回合则调用模型并落子；不是则无副作用返回状态。客户端在 AI 回合自动调用。 |
| `review` | `gameId` | 终局后自动生成/重试/复用复盘（pending 租约、失败落 error 状态）。不接受任何玩家文字。 |
| `feedback` | `gameId`, `text`（string，≤600 字） | 必须先有 `reviewStatus:"ready"` 的复盘。提交「不服」理由 → 立即带着上一版复盘重新分析，并在新 `review.feedbackResponse` 给出逐条采纳/反驳；`feedbackRound+1`。空文本 `400 FEEDBACK_EMPTY`；每局最多 3 次，超过返回 `409 FEEDBACK_LIMIT_REACHED`；复盘生成失败时保留这一轮反馈，用 `review` 重试。 |
| `state` | `gameId` | 状态刷新；同时惰性结算到期回合。 |

`GET /api/bp?gameId=<id>` 配合 `X-Player-Token` 也返回 `{state,serverNow}` 并触发超时结算。

### 6.2 `/api/room`（好友房）

| method / action | body / query | 说明 |
| --- | --- | --- |
| `POST create` | `side:"radiant"\|"dire"`, `timed:boolean` | 返回 `roomCode`, `playerToken`, `side`, `state`。 |
| `POST join` | `code` | 入座空位；已有本方 token 则幂等回到自己的座位；满员 `ROOM_FULL`。 |
| `POST start` | `code` | 仅房主且双方就位；设置首个 deadline。 |
| `POST move` | `code`, `version`, `actionId`, `heroIds[]` | 同人机 move；校验该座位是否为当前行动方。 |
| `POST review` | `code` | 首次复盘自动/重试/复用入口。终局或反馈重评失败后都用它重试；不接受玩家文字。付费策略见第 7 节。 |
| `POST feedback` | `code`, `version`, `text`（string，≤600 字；轮到自己回应已开启的反馈时，空串 = 跳过） | 必须已有 ready 复盘。每人每轮只能作答一次（幂等）；`version` 必须等于当前版本，否则 `409 STALE_STATE` 并附带最新公开 state。**第一位必须写非空理由**才能开启本轮；本轮开启后，另一位可以提交自己的理由或发空串跳过。只有双方都提交/跳过，服务器才合并本轮所有非空反馈、调用 AI 重新分析并返回新的 ready 状态；只有一方时返回 `feedback.status:"collecting"`，旧复盘保留但不调用 AI。`feedbackRound` 成功后才 +1；反馈重评不扣额度，每局最多 3 轮。 |
| `POST state` | `code` | 等价状态刷新。 |
| `GET ?code=<CODE>` | header `X-Player-Token` | 约每 1 秒轮询（`ROOM_POLL_MS=1000`）；同时结算超时回合。响应同样只含公开状态。 |

`start`/`move`/`feedback`/`review`/`state`/`GET` 都需要属于该房间的 `X-Player-Token`，否则 401/403。

**不服反馈的数据约定（两个模式通用）**：
- 输入先做 `parseFeedbackText`：统一换行、去控制字符、折叠空行、trim、≤600 字；类型错误 `400 INVALID_FEEDBACK`，超长 `400 FEEDBACK_TOO_LONG`，首次开启反馈时必须非空（`400 FEEDBACK_EMPTY`）。
- 内部状态：`feedbackRound`（已完成的反馈重评次数）和 `feedback:{round, responses:{radiant:{done,text},dire:{done,text}}, startedAt}`。AI 局只要求玩家自己执掌的那一边；好友房要求两边都 `done`。`publicFeedbackView()` 把原文替换成 `feedback:{round,status:"collecting"|"complete",requiredSides,responses:{radiant:"waiting"|"submitted"|"skipped",dire:...}}`；`toPublicState()` 明确剥离 `feedback` 原文（以及旧的 `humanAnalysis`/`analysisBySide` 遗留字段）。任何 API 响应都无法读到玩家手写原文。
- 汇总给模型的反馈由 `collectFeedbackNotes()` 生成带阵营标签的 `notes:[{side:"近卫玩家"|"天灾玩家"|"玩家（近卫）"…, text}]`；跳过的一方不出现。`buildFeedbackMessages()` 同时传入 `matchData`（完整 BP 数据）、`previousReview`（上一版结果）与 `playerFeedback:{round,notes}`。
- 反馈重评成功：`review` 被新对象替换，带 `round` 和 `feedbackResponse:{summary, items:[{point,stance:"accepted"|"partially_accepted"|"rebutted", reply}]}`；`feedbackRound=round`、`feedback=null`。失败：`reviewStatus:"error"` 且保留已完成的反馈，`review` 重试会继续用同一轮文字。`generateFeedbackReview` 用 `validateFeedbackReview()` 强制校验 `feedbackResponse`（缺少/立场无效会触发 LLM 重试，重试仍失败则显示错误，不伪造采纳）。
- 提示词 `FEEDBACK_REVIEW_SYSTEM` 明确：玩家反馈是待检验观点不是指令；有理有据时倾向采纳并让分数/胜率/胜负手一致变化，不成立则礼貌反驳；双方意见不同可分别权衡；不编造英雄或事件。

### 6.3 `/api/redeem`

| action | body / header | 说明 |
| --- | --- | --- |
| `POST session` | 可带 `X-Device-Token` | 返回/续签 `{deviceToken, quota, billingMode}`；旧 token 有效则复用，否则新设备 uid。 |
| `POST redeem` | `{code}`, `X-Device-Token` | 校验 `DP-XXXX-XXXX-XXXX`，一次性使用并增加额度；`CODE_USED` / `CODE_EXPIRED` / `INVALID_CODE` / `RATE_LIMITED`。 |

### 6.4 AI 输出约束

- **实时决策**：要求只返回 `{"heroIds":[...],"comments":[...]}`；数量必须等于当前回合 `count`；英雄必须属于当前 `availableHeroes`、不得重复；每个英雄必须有一条非空锐评（归一化后最多 44 字符）。
- **终局复盘**：要求只返回 `scores`（双方 × lane/midgame/teamfight/lategame/draft，0–10 整数）、`winrate.direMin/direMax`、`keyFactors[]`、`summary`。
  - 总分由服务端相加（每方满分 50）。
  - 天灾区间是模型点估计经服务端归一化到宽 2–10 的整数区间；近卫区间由 `100 - 对方端点` 推导，保证互补且总概率 100%。
  - 字符串统一去控制字符、限长；前端全部按纯文本转义。

---

## 7. 全免费默认 & 后期切付费

**当前默认 `BILLING_MODE="free"`**：所有功能开放，`/api/redeem` 仍然可用、设备会话仍会签发，但不会扣减任何额度，也不限制 AI 对局/复盘。首页只显示“全功能限免中”，不显示付费入口。

### 7.1 切到付费模式

1. 把 `wrangler.toml` 的 `[vars]` 改为 `BILLING_MODE = "paid"`，按需调整 `FREE_SIGNUP_CREDITS`、`PRICE_AI_GAME`、`PRICE_ROOM_REVIEW`，`npm run deploy`。
2. 生成卡密（明文只在本地 `scripts/out/`，已被 gitignore）：

   ```powershell
   npm run codes -- --count 50 --credits 10 --batch launch-2026
   # 可选：--days 30 设置过期天数；--out 其他目录
   ```

   生成 `scripts/out/cards-<batch>.json`（KV bulk 导入用，值为字符串）和 `cards-<batch>.txt`（明文卡密）。把 JSON 导入生产 KV：

   ```powershell
   npx wrangler kv bulk put "scripts/out/cards-launch-2026.json" --namespace-id=<生产 BP_KV 命名空间 ID> --remote
   ```

   明文卡密只存本地，发给用户后请自行删除；服务端只存其 SHA-256 哈希。
3. 付费模式下页面会出现“剩余 N 次”入口和兑换弹窗；额度耗尽时 AI 开局/复盘返回 `402 PAYMENT_REQUIRED`，前端自动弹兑换框。

### 7.2 付费策略（已实现）

- 新设备：`FREE_SIGNUP_CREDITS`，默认 2 次。
- **人机房**：`start` 时扣 `PRICE_AI_GAME`（默认 1 次），包含整局所有 AI 选人 + 终局复盘；复盘不再另扣。启动后放弃不退款。
- **好友房**：BP 本身永远免费；首次终局 AI 复盘扣 `PRICE_ROOM_REVIEW`（默认 1 次）。优先扣房主（房间创建者）；房主额度不足时，由主动发起复盘/点重试的玩家扣自己的额度。模型复盘失败时会自动退回本次扣除的额度。**「不服」反馈后的重新分析不另扣额度**，每局最多 3 次。
- 免费模式下以上扣减全部短路，不会写额度账本。

### 7.3 上线前请知道的边界

- 匿名设备额度靠 localStorage 里的签名 token；用户清缓存/换设备会得到新身份，**不是防刷级账号体系**。要真正收费，建议接微信 OAuth/OpenID，或用 Cloudflare D1 做订单/核销事务。
- KV 是最终一致性存储：卡密核销是“读 → 写标记 → 加额度”的尽力而为流程，极端并发下理论上存在竞态；卡密大规模销售前建议迁移到 D1 / Durable Objects 的原子逻辑。
- 付费模式的 API 流程（开局扣次、额度不足 402、兑换、好友复盘扣款/返还）有自动化测试；**默认验收路径是免费模式**。启用付费前请按你的发卡与客服流程自行做一次完整验收。
- 没接真实支付渠道（微信支付/支付宝），本版只提供卡密兑换与额度闸门。

---

## 8. 部署到 Cloudflare Pages

**最省心的路线：GitHub Desktop 上传代码 → Cloudflare Pages 连接 GitHub → 以后每次 Commit / Push 自动部署。** 全程只用浏览器 + GitHub Desktop，不需要敲命令；每一步的按钮名称、填什么、怎么排错见独立教程 **[docs/DEPLOY-BEGINNER.md](docs/DEPLOY-BEGINNER.md)**（纯小白版）。

简要流程：

1. **建 KV**：Cloudflare Dashboard → Storage & Databases（旧名 Workers KV）→ KV → Create a namespace，命名 `BP_KV`，创建后复制它的 **Namespace ID**（32 位字符串）。
2. **填 KV ID**：用记事本打开项目根目录 `wrangler.toml`，把 **两处** `00000000000000000000000000000000` 全部替换成刚复制的 ID，保存。
   - 两处分别是 Production 和 Preview 的 `BP_KV` 绑定；新手阶段两者共用同一个命名空间即可，以后想隔离预览数据再拆。
   - 本项目已有 `wrangler.toml`，Cloudflare 会把它当作 Pages 绑定的配置来源；**不需要、也不要在 Dashboard 里再手工添加同名 KV 绑定**。
3. **传 GitHub**：GitHub Desktop → File → Add Local Repository → 选你的项目文件夹（直接包含 `package.json` 的那一层，不要多套一层文件夹）→ 若提示不是 Git 仓库就创建仓库 → 确认变更列表里**没有 `.dev.vars` / `node_modules` / `.wrangler`** → Commit → Publish repository。
4. **连 Cloudflare**：Dashboard → Workers & Pages → Create application → 在页面底部选 Continue to Pages / Get started（新版界面可能把 Pages 入口折叠在底部）→ Import an existing Git repository → GitHub → 授权并选择你的仓库 → Begin setup。
   - Production branch：`main`
   - Framework preset：`None`
   - Build command：`npm run build:css`
   - Build output directory：`public`
   - Root directory：留空
   - Environment variables：留空 → **Save and Deploy**，等 1–3 分钟。
5. **加两个 Secret**（只在 Cloudflare 网页里加，不写进代码）：项目 → Settings → Variables and Secrets → 添加类型为 **Secret** 的 `SESSION_SECRET` 与 `LLM_API_KEY`。
   - `SESSION_SECRET` 可用 `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"` 生成 64 位 hex。
   - `LLM_API_KEY` 填 DeepSeek（或你的 OpenAI 兼容服务）的 Key。
   - 保存后：Deployments → 最新部署右侧 `…` → **Retry deployment**，新变量才会生效。
6. 打开 Cloudflare 给出的 `https://<项目名>.pages.dev`，进“人机对战”试一局；AI 锐评正常、终局能出复盘评分即部署成功。

> 默认 `wrangler.toml` 已配好 DeepSeek 兼容参数（`LLM_BASE_URL=https://api.deepseek.com/v1`、`LLM_MODEL=deepseek-chat`）。如果你用别的服务，改 `[vars]` 里的这两行、Commit/Push 即可。`LLM_API_KEY`、`SESSION_SECRET` 永远不要提交到 GitHub。

### 让好友房不卡：给 `BP_DB` 绑定 D1（强烈建议）

**为什么加**：Cloudflare KV 的读取默认会在边缘缓存 60 秒；两个人用手机在不同网络下，一方落子后另一方可能要等缓存过期才能看见（这就是“对面 10 秒后才更新”的主要原因）。前端已经从 2 秒轮询改为约 1 秒轮询，但**只有绑定 D1 才能绕过 KV 的缓存延迟**。绑定后好友房状态由同一个强一致 D1 数据库读写；没绑定时代码自动回退 KV，仍能玩但同步会慢。

1. Cloudflare Dashboard → **Storage & Databases → D1 SQL database** → **Create database**；Name 填 `dota1bp-rooms`（可随意），Location 用默认 Automatic → 创建。
2. 打开这个数据库，在页面里复制 **Database ID**（一串 UUID）。
3. 打开项目根目录 `wrangler.toml`，找到 `OPTIONAL BUT RECOMMENDED` 注释下面的三行，把 `#` 去掉，并把 `<YOUR_D1_DATABASE_ID>` 换成刚复制的 ID：

   ```toml
   [[d1_databases]]
   binding = "BP_DB"
   database_name = "dota1bp-rooms"
   database_id = "你的 D1 Database ID"
   ```

4. GitHub Desktop → **Commit to main → Push origin**；等 Cloudflare Pages 的新部署成功。不需要手动建表：第一次请求时 `room-store.js` 会自动执行 `CREATE TABLE IF NOT EXISTS room_state (...)`。
5. 验证：打开/新建一个好友房，两台的页面版本应同步更新，约 1 秒内看到对方动作；旧房间第一次打开会自动从 KV 复制到 D1。没有 D1 绑定时 `wrangler.toml` 不写那段配置，部署不会报错。

> D1 免费额度对这类小游戏足够；本项目的 D1 只存好友房状态（每个房间一行 JSON），人机对局/额度/卡密仍在 KV。D1 行的 `updated_at` 过期判断沿用 `ROOM_TTL_SECONDS`（默认 24h）。如果之后在 Cloudflare 配置里看到 D1 相关报错，先确认上面的 `database_id` 完全一致并已经重新部署。

**不想用 GitHub 的命令行捷径**（可选）：先在 Dashboard 建好 `BP_KV` 并把 ID 填进 `wrangler.toml`，然后：

```powershell
npx wrangler login
npm run build:css
npx wrangler pages project create dota1-bp-arena --production-branch main
npx wrangler pages secret put SESSION_SECRET --project-name dota1-bp-arena
npx wrangler pages secret put LLM_API_KEY --project-name dota1-bp-arena
npm run deploy
```

`npm run deploy` 等价于 `npm run build:css && wrangler pages deploy public --project-name dota1-bp-arena`，会自动打包 `functions/` 为 Pages Functions。之后 `*.pages.dev` 域名（或自定义域名）即可打开。

**微信内访问提示**

- 页面是移动端竖屏优先、全站 HTTPS，无外链运行时依赖；战报复制与长按保存已做微信兼容回退。
- 想自定义微信分享卡片标题/缩略图，需要已认证公众号 + 微信 JS-SDK 签名；本版只设置了页面 `<title>`/meta，直接发链接可正常打开，但分享卡片样式由微信决定。此项未接入。
- `pages.dev` 在部分中国大陆网络下可能不稳定；正式向微信用户分发建议绑定自己的域名并完成 ICP 备案。Cloudflare 中国大陆网络加速需按 Cloudflare 的 China Network 要求单独开通，本项目未依赖。
- 生产密钥放 Cloudflare Secret（Dashboard 或 `wrangler pages secret put`）；不要手动把 `.dev.vars` 上传或提交。部署后若首页能打开且人机对局能正常开始/结束，说明 Functions 与 KV 绑定正常。

### Cloudflare 免费额度直觉

- 好友房每约 1 秒每端轮询 1 次。未绑 D1 时是 KV 读（免费档 10 万读/天）；绑 D1 后变成每端每次 1 行 `SELECT`（免费档 500 万行读/天、10 万行写/天，对少量试玩非常宽裕）。反馈重评每局最多 3 次，会额外增加 LLM Token 消耗。
- 人机房无轮询，只有操作、AI 回合和复盘调用；主要成本是 LLM Token 与 Worker 请求数。
- 绑 D1 后好友房每次动作/轮询都读主库，没有 KV 边缘缓存；如果要做到推送级实时（毫秒级、无需轮询）或更高频房间，升级 path 是 Durable Objects + WebSocket；当前 1 秒轮询 + D1 已能让双人 BP 足够跟手。

---

## 9. 测试与验收

```powershell
npm test
```

当前 35 个测试（`node --test`，很快）：

- **状态机**：112 英雄/37-35-40 校验；28 人池无重复且随机；完整 10 回合/14 次锁定/各 5 Pick；非法回合、人数、重复、不可选英雄拒绝；限时超时只约束真人回合、双选超时选 2 人并重置计时；好友 start 条件；公开状态剥离 token 哈希/ownerUid。
- **API 流程**（Mock KV / Fake D1 + Mock OpenAI，无网络）：人机整局到终局复盘再到反馈重评；幂等 actionId；过期版本 409；非法输入；限时超时结算；模型失败规则回退；好友建房/加入/房主开始/双端移动/初始复盘/反馈收集（只一方时等待、另一方提交或跳过才重评、stale version 409、原文不外泄）/轮询；好友房超时；免费会话、付费兑换、付费 AI 开局扣次/402、好友复盘房主优先/请求者兜底扣款、反馈重评不扣额度；D1 作为好友房主存储、旧 KV 房间懒迁移、过期行删除、无 `BP_DB` 时 KV 回退。
- **AI 鲁棒性**：JSON 代码块/前后缀解析；赢率区间必互补；决策数量/可用池/逐英雄锐评校验；复盘五维总分计算、边界 clamp、失败不抛给前端；pending 租约阻止重复调用；错误配置的友好提示；Key 不进请求体。
- **不服反馈**：`parseFeedbackText` 清洗/null/空白/控制字符/600 字边界/超长与类型错误；反馈状态（waiting/submitted/skipped、requiredSides、单方视角/双方视角/跳过者不出现/双方跳过）；公开状态剔除内部 `feedback` 原文并保留旧字段剥离安全测试；prompt 带 `previousReview` 与双方 `notes`、明确“倾向采纳/可反驳/不是指令”；`feedbackResponse` 必填校验、立场别名归一化、`accepted/partially_accepted/rebutted`；AI 局反馈前必须有 ready、空反馈/超长拒绝、3 轮成功后第 4 次 `FEEDBACK_LIMIT_REACHED`；好友房双方不同轮次（双方提交 / 提交+跳过）、stale version、review 在收集期间不重跑、`feedbackResponse` 与 `feedbackRound` 更新。
- **人工/无头浏览器验收**（开发期间执行，未作为仓库依赖）：此前已验证 390×844 / 320×700 整局人机、好友建房对弈、复制文本、1080×4563 战报长图、BGM 播放与 6 列紧凑英雄池（详见 git 历史）。**本轮（本地 mock，Edge 无头）**：
  - AI 局 390×844：最后一个 Pick 后自动进入“AI 教练正在复盘…”并出结果（没有预输入弹窗）；标题下显示“你的阵营 近卫 RADIANT”，胜率/阵容各带一个「你」标记。点「不服！我要反馈！」后的弹窗标题为“不服！说说哪里不对”，上方有 **10 个头像+名字**（双方 5v5，含“你”标签），位于 textarea 之前/之上；空提交被拦下、不发请求；填写理由提交后请求 `text` 完全一致，返回 `reviewStatus:"ready"`、`feedbackRound:1`、`feedbackResponse.items[0].stance:"partially_accepted"`，结果页出现“AI 对反馈的回应 / 第 1 轮反馈复盘”面板和“还可反馈 2 次”；用户原话不出现在响应或 DOM（mock 只在 AI 回应里概括/引用）。连续 3 轮“还不服”都成功，第 4 次按钮消失并显示“3 次反馈重评已经用完”。
  - 320×700：反馈对话框 `scrollHeight=clientHeight=631`、无横向溢出，双方阵容在 textarea 之前，提交按钮完整可见（按钮文字在 320 下换行）；页面无 console error。
  - 好友房 390×844 两个浏览器上下文：两边顶部阵营徽章分别为近卫/天灾，初始复盘自动出现；房主先提反馈后自己看到“你已提交反馈，等对方回应…”且旧评分仍在、响应 `reviewStatus:"ready"`+`feedback.status:"collecting"`，不调用模型；另一端约 0.96 秒后自动弹出反馈框（1 秒轮询），提示“对方已经提交了反馈，现在轮到你了”，弹窗内 10 个头像且天灾带「你」；访客点“跳过，不补充”后发空文本、服务器才合并并出新一轮结果，两边都出现反馈回应面板、房主侧剩余次数变 2；反馈原文不在任何 API 响应中。
  - **D1 路径**：用内存 Fake D1 单测了 `BP_DB` 的建表 SQL、upsert、查询、删除过期行、create/join/start/move 通过 API 走 D1 且不写 KV、旧 KV 房间首次读取自动迁移；另外用 `wrangler pages dev --d1=BP_DB` 的**真实本地 SQLite D1** 跑通 create→join→start→整局 10 回合→初始复盘→好友反馈重评（ready / feedbackRound 1 / feedbackResponse）并轮询确认。**线上 Cloudflare D1 还需要你按第 8 节手动创建数据库并把 Database ID 填进 `wrangler.toml`（本环境没有你的 Cloudflare 账号）**。

常用脚本：

| 命令 | 作用 |
| --- | --- |
| `npm run dev` | 本地 Pages 开发服务（`127.0.0.1:8788`） |
| `npm run build:css` | 编译 Tailwind v4 → `public/app.css` |
| `npm run watch:css` | 监听编辑 CSS |
| `npm test` | 运行 35 个 `node:test` 测试 |
| `npm run mock:llm` | 本地假模型（不部署） |
| `npm run audio:bgm` | 重新合成默认 BGM（`scripts/generate-bgm.mjs`） |
| `npm run codes -- --count 20 --credits 10 --batch launch` | 生成卡密与 KV bulk JSON |
| `npm run sync:avatars` | 重新下载/补齐 112 张头像；`-- --force` 强制重下 |
| `npm run deploy` | 构建 CSS 并部署到 Pages 项目 `dota1-bp-arena` |

---

## 10. 素材、限制与声明

- **英雄库版本**：以 DotA Allstars 6.83d（6.83 系最终常用版本）为基线，112 名英雄，力量 37 / 敏捷 35 / 智力 40。名单与属性参考了 [83dota 6.83 英雄资料](https://83dota.com/database/heroes/) 及 [DotA one 英雄列表](https://www.dotaone.com/heroes.html) 等粉丝资料并核对；中文主名采用 Dota 1 常用叫法，英文名/Dota 2 译名/常见简称放别名。不同汉化版本叫法可能不同，你可以在 `public/heroes.js` 改 `name`/`aliases` 后重新构建。
- **头像**：112 张均下载自 83dota 的公开静态资源（`/assets/heroes/<portraitId>/1.jpg`），100×100 JPEG，存于 `public/assets/heroes/<id>.jpg`，不热链。`heroes.js` 每名英雄都有 `avatar` 字段；缺图或加载失败时自动回退为带属性配色的文字头像。后期升级高清/授权图只需替换同名文件或改 `avatar`，无需改界面逻辑。`scripts/sync-avatars.mjs` 可重新下载/补齐。
- **版权**：本项目是非官方粉丝作品，与 Valve、Blizzard、IceFrog 或 83dota 无关联；Dota / Warcraft 角色名称、头像等权利归各自权利人。适合个人、非商用娱乐；若要商业运营或开付费，请先替换为原创/已授权素材并自行确认合规。
- **AI 内容**：模型选人与复盘仅供娱乐，可能判断失误；实时 AI 失败时备用策略会标注；复盘失败时不会伪造评分，需重试或检查 Key/额度。
- **KV 最终一致性**：跨地区轮询同步可能有延迟；已用版本/幂等/座位校验避免状态写乱，但本架构不承诺强一致实时。见第 8 节升级建议。
- **未包含**：官方 CD 的 24/27 人池、二轮 Ban、微信 OAuth 登录、微信 JS-SDK 自定义分享卡片、真实支付渠道、排行榜/历史战绩列表。这些都不在本次确认的规则内，或属于后续可选的变现/账号升级。

---

**Enjoy the 6.83 summer.** 当前默认全功能免费，直接 `npm run dev` 或在配置好账号后 `npm run deploy` 即可开始。
