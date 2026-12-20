# 纯小白部署教程：GitHub Desktop → Cloudflare Pages

这份教程只讲一条路线：**先把项目传到 GitHub，再让 Cloudflare Pages 连接 GitHub，自动构建并上线。** 以后你改代码，只要在 GitHub Desktop 里 Commit → Push，Cloudflare 就会自动重新部署。

全程用浏览器 + GitHub Desktop，不需要敲命令（只有生成一个随机密钥时用一下 Node 命令）。大约 15–25 分钟。Cloudflare Pages 免费计划不需要信用卡。

- 项目文件夹：存放本项目的文件夹（下面简称「项目文件夹」）。打开后应该直接能看到 `package.json`、`functions`、`public`、`wrangler.toml`。
- 需要的账号：GitHub 账号（先安装并登录 GitHub Desktop）、Cloudflare 账号
- 可选但推荐：DeepSeek API Key（没有 Key 也能部署，BP 人机可玩但用规则备用策略，终局 AI 复盘会提示未配置）

> 官方参考：[Cloudflare Pages Git integration](https://developers.cloudflare.com/pages/get-started/git-integration/) · [Pages 使用 wrangler.toml 配置](https://developers.cloudflare.com/pages/functions/wrangler-configuration/)

---

## 先记住三条“不要”

1. **不要把 `.dev.vars` 传到 GitHub**。里面是本地开发用的密钥文件，已被 `.gitignore` 忽略。GitHub Desktop 的提交列表里不应该出现它。
2. **不要把真实 API Key 写进 `wrangler.toml`、`public/` 或任何代码文件**。Key 只放 Cloudflare 的 Variables and Secrets。
3. **创建 KV 后，必须把 `wrangler.toml` 里的两处 `000000...` 换成真实 ID**，否则部署后房间/对局会报“服务端未绑定 BP_KV”。本项目有 `wrangler.toml` 后，它就是绑定的来源，不需要在 Cloudflare 网页里再手工加 KV 绑定。

---

## 第 0 步：注册/登录两个账号

1. 浏览器打开 <https://github.com>，注册或登录 GitHub。记住你的用户名。
2. 打开 GitHub Desktop，确认已经登录（菜单 GitHub Desktop → Options/Settings → Accounts 里能看到你的 GitHub 账号）。
3. 浏览器打开 <https://dash.cloudflare.com>，注册或登录 Cloudflare。左侧能看到 **Workers & Pages**（或“计算(Workers) → Workers 和 Pages”）即可。

如果还没有大模型 Key：可以先跳过第 4 步里的 `LLM_API_KEY`，先把网页部署出来；以后随时可以补加。DeepSeek 的 Key 在 <https://platform.deepseek.com> 的 API keys 页面创建，充一点余额即可。

---

## 第 1 步：创建 KV 命名空间，把 ID 填进 `wrangler.toml`

1. 登录 Cloudflare Dashboard，左侧进入 **Storage & Databases**（旧界面叫 **Workers KV** / **KV**）。
2. 点 **KV** → **Create a namespace**（创建命名空间）。
3. 名称填 **`BP_KV`**，点添加/创建。
4. 在 KV 列表中找到刚建的 `BP_KV`，复制它的 **Namespace ID**。它是一串 32 位的字母数字，例如 `a1b2c3d4e5f60718293a4b5c6d7e8f90`（这是例子，不是你的）。**不要复制名称，要复制 ID。**
5. 回到电脑，打开你的项目文件夹，用记事本打开 **`wrangler.toml`**（右键 → 打开方式 → 记事本）。
6. 按 `Ctrl+H` 打开替换：
   - 查找内容：`00000000000000000000000000000000`
   - 替换为：你刚复制的 32 位 ID
   - 点 **全部替换**。应该提示替换了 **2 处**（Production 一处、Preview 一处；新手阶段两者共用同一个 KV 就行）。
7. 保存文件。改完后相关片段应该像这样（`id` 换成你的真实 ID）：

   ```toml
   [[kv_namespaces]]
   binding = "BP_KV"
   id = "你的32位ID"

   [[env.preview.kv_namespaces]]
   binding = "BP_KV"
   id = "你的32位ID"
   ```

   **不要改 `binding = "BP_KV"` 这个名字**，代码里就是按这个名字读取 KV 的。

> 检查：在记事本里按 `Ctrl+F` 搜 `00000000000000000000000000000000`，应该搜不到了。

---

## 第 2 步：用 GitHub Desktop 把项目传上 GitHub

1. 打开 **GitHub Desktop**。
2. 菜单 **File → Add Local Repository…**。
3. 点 **Choose…**，选择你的项目文件夹（直接包含 `package.json` 的那一层），然后点 Add。
4. 如果弹出 **“This directory is not a Git repository. Would you like to create a repository here instead?”**（这个目录不是 Git 仓库，要在本地创建仓库吗？）→ 点 **create a repository**。
   - Name 填：`dota1bp`
   - Git ignore：选 **None**（项目里已经有 `.gitignore`，不要覆盖）
   - License：选 **None**
   - 点 **Create Repository**。
   - ⚠️ 仓库目录必须是项目文件夹本身（直接包含 `package.json` 的那一层）。如果 GitHub Desktop 显示的路径末尾多套了一层同名子文件夹，发布出来的仓库只会是个空壳。
5. 看 GitHub Desktop 左侧的 **Changes（变更）**。它应该列出几十个文件，例如 `README.md`、`functions/...`、`public/...`、`src/...`、`tests/...`、`package.json`、`wrangler.toml` 等。
   - **绝对不能出现**：`.dev.vars`、`node_modules`、`.wrangler`、`release/`、`scripts/out`。
   - 如果看到了 `.dev.vars`，先停下来，不要提交；检查项目根目录的 `.gitignore` 是否还在，或把这个文件从 Changes 列表里排除。
   - 这里没有真实 Key，所以没看到 `.dev.vars` 是正常的。
6. 左下角 Summary 填一句：`Initial commit - Dota 1 6.83d BP simulator`，点 **Commit to main**。
7. 然后点顶部的 **Publish repository**。
   - Name：`dota1bp`
   - Description：可留空
   - **Keep this code private**：建议勾选（Private，私有仓库 Cloudflare 也能连）；不勾也可以，代码里没有密钥。
   - 点 **Publish repository**。
8. 完成后打开 <https://github.com/你的用户名/dota1bp> 应该能看到项目文件。以后改代码也在这里 Commit → Push。

> 如果 GitHub Desktop 把文件分成很多个，确认 `wrangler.toml` 的最新版本已经 Commit 并 Push 成功。你修改 KV ID 是在第 1 步，早于这次提交，所以应该在首次提交里。

---

## 第 3 步：Cloudflare Pages 连接 GitHub 并首次部署

1. 打开 Cloudflare Dashboard，左侧 **Workers & Pages**。
2. 点 **Create application**（创建应用）。
3. Cloudflare 现在可能优先推荐 Workers；在页面**底部**找到并点 **Continue to Pages / Get started / Import an existing Git repository** 一类的链接，进入 Pages 的 Git 部署流程。
   - 如果创建页面完全看不到 Pages 字样，也可以直接打开：<https://dash.cloudflare.com/?to=/:account/workers-and-pages>，找 Pages 标签。界面文字会更新，认准 **Pages** 和 **Connect to Git / Import an existing Git repository**。
4. 选择 **GitHub** → 点授权按钮。浏览器会跳到 GitHub：
   - 登录 GitHub（如果还没登录）。
   - 选 **Only select repositories**（只授权选中的仓库）→ 勾选 `dota1bp`。
   - 点绿色 **Install & Authorize**（安装并授权）。
   - GitHub 可能会要求输入密码/二次验证，这是 GitHub 官方的正常授权，照做即可。
5. 回到 Cloudflare，在仓库下拉框里选中你的 `dota1bp`，点 **Begin setup**。
6. 在 **Set up builds and deployments** 页面按下面填（字段名以你看到的为准）：

   | 字段 | 填什么 |
   | --- | --- |
   | Project name | `dota1-bp-arena`（如果已被占用，随便加几个字，比如 `dota1bp-你的名字`；它会变成网址前缀） |
   | Production branch | `main` |
   | Framework preset | `None`（没有这个选项就保持默认，不要选 Vite/Next.js 等框架） |
   | Build command | `npm run build:css` |
   | Build output directory | `public` |
   | Root directory (advanced) | 留空 |
   | Environment variables | **留空，不要在这里填 Key** |

7. 点 **Save and Deploy**。Cloudflare 会自动安装依赖、运行 `npm run build:css`、打包 `functions/` 并部署。首次构建/部署通常 1–3 分钟。
8. 看到成功状态后，会得到一个网址，类似：
   `https://dota1-bp-arena.pages.dev`（如果你的项目名不同，以页面显示的为准）。
9. 先在电脑浏览器打开这个网址：能显示“遗产征召 / 28 人随机池 BP 模拟器”的首页就说明静态页面和构建成功了。

### 这一步最容易遇到的构建错误

- **`npm ERR! Missing script: "build:css"`** 或 **`Could not detect build output directory`**：多半是仓库根目录不对。确保你 Add Local Repository 选的是项目文件夹，这个目录下面直接就有 `package.json`；如果它下面还有一层同名文件夹，说明选错了层。
- **`Error: Cannot find module ... tailwindcss`**：先确认 `package-lock.json` 也已提交到 GitHub；然后在 Pages 项目 Settings → Variables and Secrets 里添加环境变量 `NODE_VERSION`，值 `22`（Production 和 Preview 各加一份），再 Retry deployment。
- **`wrangler.toml` 相关错误 / `Invalid KV namespace ID`**：回到第 1 步检查两处 `000...` 是否都已替换成 KV 的真实 **ID**（不是名称），引号不能删，不能有空格。改完在 GitHub Desktop Commit → Push，Cloudflare 会自动重试。

---

## 第 4 步：在 Cloudflare 里添加两个 Secret

> 为什么不在上一步的 Environment variables 里填？因为那些可能被当成普通构建变量看到；密钥请用专门的 **Secret** 类型。

1. 进入刚创建的 Pages 项目（Cloudflare Dashboard → Workers & Pages → 点你的项目）。
2. 点 **Settings** → **Variables and Secrets**。
3. 先准备 `SESSION_SECRET`：在项目文件夹打开 PowerShell，运行下面命令，复制输出的 64 位随机字符串：

   ```powershell
   node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
   ```

   它只是给设备的匿名额度令牌签名用的随机串，不是任何账号的密码。
4. 点 **Add**（添加变量）：
   - **Type**：选 **Secret**（密钥，不要选 Text/Plaintext）
   - **Variable name**：`SESSION_SECRET`
   - **Value**：粘贴刚才生成的 64 位字符串
   - **Environment**：选 **Production**；如果页面有 Preview 复选框/标签，也勾上（或稍后再加一次）
   - 保存。
5. 再点 **Add** 添加另一个：
   - **Type**：**Secret**
   - **Variable name**：`LLM_API_KEY`
   - **Value**：你的 DeepSeek API Key（`sk-` 开头）；没有 Key 可以先不添加
   - 环境同样选 Production（预览也加上）
   - 保存。
6. **变量改动不会立刻进到已经构建完成的部署里**：进入项目的 **Deployments**，找到最上面最新的一次部署，点右侧 `…` → **Retry deployment**（重试部署）。等它重新变成绿色成功。
   - 或者你也可以在 GitHub Desktop 改一个无关紧要的 README 空格重新 Push，也会触发新部署。
7. 打开站点测试：
   - 点“人机对战” → 选边、选计时 → 开始 BP。
   - AI 回合应该显示“AI 教练正在思考…”并给出带锐评的英雄。
   - 打完最后一个 Pick 后会自动生成“终局复盘”和五维评分（现在不再先弹输入框）。标题下会写着 **你的阵营：近卫 / 天灾**，胜率和阵容里你的那一边也带「你」字。
   - 看结果不服气？点结果下方的 **「不服！我要反馈！」**。弹窗的文本框上方会保留双方完整阵容（带「你」标记），在下面写你不服的理由（最多 600 字），再点提交。AI 会重新分析，并在新结果里给出 **「AI 对反馈的回应」**：每条意见都标注“采纳 / 部分采纳 / 反驳”和理由；有道理的意见会倾向采纳，不成立的会被反驳。还不服可以再点一次，**每局最多 3 次**，反馈重评不另扣额度。
   - 好友房的反馈也讲公平：一方先提交反馈后，另一方会自动看到“对方已经提交了反馈，现在轮到你了”，可以写自己的看法或点 **「跳过，不补充」**；双方都提交或跳过之后，AI 才会把两边意见合并重新分析，在这之前旧结果保留、不会先调用 AI。反馈原文不会出现在 API/对方输入框里，但 AI 的回应会展示给双方，可能概括或引用你写的观点，所以不要写密码等敏感信息。
   - 部署后网页通过 `https://` 打开，复制按钮和长按保存图片才会按 HTTPS 能力工作。

DeepSeek 的地址和模型已经写在 `wrangler.toml` 里了（`https://api.deepseek.com/v1`、`deepseek-chat`），新手不用改。用其他 OpenAI 兼容服务时，改 `wrangler.toml` 里的 `LLM_BASE_URL` / `LLM_MODEL`，Commit → Push，再在 Cloudflare 里设置对应的 `LLM_API_KEY`。

---

## 第 4.5 步（强烈建议）：创建 D1 数据库，解决好友房同步慢

**为什么要做**：Cloudflare KV 的读取默认会在边缘缓存 60 秒，好友房用 KV 时，一台手机操作后另一台可能要等很久才能看到（这就是之前“对面 10 秒才变化”的主要原因）。新代码已经支持把好友房状态放到 **D1**（强一致数据库），前端也改成了约每 1 秒轮询。**不创建 D1 也能玩，只是同步可能仍然慢；创建并绑定后才会变快。** 这一步只需要做一次，大约 1 分钟。

1. 打开 Cloudflare Dashboard → 左侧 **Storage & Databases** → **D1 SQL database** → **Create database**。
   - **Name**：`dota1bp-rooms`
   - **Location**：保持默认（Automatic）
   - 点 Create。
2. 点开刚创建的数据库，复制页面上显示的 **Database ID**（一串像 UUID 的字符，不是名字）。
3. 用记事本打开项目根目录的 **`wrangler.toml`**，找到这段被 `#` 注释掉的配置（大约在 KV 配置下面）：

   ```toml
   # [[d1_databases]]
   # binding = "BP_DB"
   # database_name = "dota1bp-rooms"
   # database_id = "<YOUR_D1_DATABASE_ID>"
   ```

   把这三行前面的 `#` 和空格删掉，把 `<YOUR_D1_DATABASE_ID>` 换成第 2 步复制的 ID（**保留双引号**），保存。改完应类似：

   ```toml
   [[d1_databases]]
   binding = "BP_DB"
   database_name = "dota1bp-rooms"
   database_id = "8b1c2d3e-4f56-7890-abcd-1234567890ef"
   ```

4. 打开 GitHub Desktop → Summary 填 `Enable D1 room sync` → **Commit to main** → **Push origin**。
5. 等 Cloudflare Pages 新部署变成 **Success**，再打开好友房试。**不需要手动建表**：第一次请求时程序会自动创建 `room_state` 表；旧 KV 房间第一次打开会自动复制到 D1。

> 实在不想自己改 `wrangler.toml`：把 Database ID 发给维护代码的人，让对方帮你加进配置并推送即可。不要把 ID 和 API Key 搞混：这个 ID 不是密钥，但也不要用错。

---

## 第 5 步：以后怎么更新

1. 改项目文件。
2. 打开 GitHub Desktop：左侧会显示改动 → 填 Summary → **Commit to main** → **Push origin**。
3. Cloudflare 看到 `main` 有新提交，会自动安装、构建、部署。1–3 分钟后刷新你的网址。
4. 如果改了 `wrangler.toml`（例如以后切付费模式 `BILLING_MODE = "paid"`），也是 Commit → Push；改 Secrets 则要在网页里改完再 Retry deployment。

> 不再需要在本地运行 `npm run deploy`；GitHub 路线是 Cloudflare 自动构建的。

---

## 第 6 步（可选）：绑定自己的域名、在微信里打开

- 部署出来的 `https://xxx.pages.dev` 可以直接发到微信里点开。国内网络下 `pages.dev` 速度有时不稳定；免费先用它没问题。
- 想长期在微信里给朋友玩：Cloudflare 项目 → **Custom domains** → 添加你的域名并按提示改 DNS；HTTPS 证书会自动签发。国内正式分发通常需要域名完成 ICP 备案；这部分按你的域名注册商/云厂商要求办。
- 微信里直接发链接可以打开；自定义“分享卡片缩略图”需要已认证公众号和 JS-SDK，本项目没有接，不影响游戏和战报复制。

---

## 常见问题速查

| 现象 | 可能原因 | 怎么办 |
| --- | --- | --- |
| 首页打得开，但开局/建房报错、页面提示“服务端未绑定 BP_KV” | `wrangler.toml` 的 KV ID 还是 0 或填错 | 第 1 步重新复制 Namespace ID，替换两处，Commit/Push |
| 好友房一台手机操作后，另一台要好几秒才更新 | 还没绑 D1，KV 的读取缓存导致延迟 | 按第 4.5 步创建 D1 并在 `wrangler.toml` 启用 `BP_DB`，Commit/Push；只改轮询间隔无法消除 KV 缓存 |
| 构建成功但 AI 不动；或点开显示“AI · 备用策略” | Key 未配、Key 错误、额度用完、服务不可用 | 检查 Cloudflare Secret `LLM_API_KEY`；模型异常时备用策略是预期兜底，不影响对局进行 |
| 终局显示“AI 复盘暂时没能完成” | 同上；或 `LLM_API_KEY` 没在最新部署生效 | 核对 Key；Settings 里改完后必须 Retry deployment |
| 点反馈后显示“AI 回应反馈时暂时卡住了” | 模型超时或没按格式返回 `feedbackResponse`；本轮反馈已保存 | 点“重新回应反馈”重试，不用重新输入；多次失败检查 Key / 额度 / 服务状态 |
| 构建报 `Missing script: build:css` | 仓库根目录不是项目根目录 | 确认仓库根下有 `package.json`；或 Pages 的 Root directory 填正确的子目录 |
| 构建报 Node / Tailwind 版本问题 | 默认 Node 版本较低 | Pages 项目 Settings → Variables and Secrets 添加 `NODE_VERSION = 22`（Production + Preview），Retry deployment |
| 打开 GitHub 仓库只看到一个 `.gitattributes`，项目文件全没有 | GitHub Desktop 把新仓库建在了项目文件夹里层的同名子文件夹，真正的项目根目录没被 Git 管理 | 让仓库根目录回到直接包含 `package.json` 的那一层，再重新 Commit 并 Push；确认 GitHub Desktop 顶部显示的 Repository 路径没有多套一层同名文件夹 |
| `wrangler.toml` 错误 | 替换 ID 时删了引号/多了空格，或只替换了一处 | 用记事本撤销重做，确保两处 `id = "真实的32位ID"` 完整 |
| Cloudflare 仓库列表里找不到 GitHub 仓库 | GitHub App 没有给该仓库权限 | 在 Cloudflare 连接 GitHub 的页面重新授权，或到 GitHub → Settings → Applications → Cloudflare Pages → Repository access 加上 `dota1bp` |
| 不小心把 `.dev.vars` 提交了 | `.gitignore` 缺失或被绕过 | 立即到 DeepSeek 后台撤销/重置 `LLM_API_KEY`；再把文件从仓库删除并重新提交。不要把密钥留在 GitHub 历史里 |
| Cloudflare 一直要绑卡/付费 | 进错到 Workers Paid 或域名购买页面 | Pages 免费版无需付款；使用 **Pages** 的 Git 集成即可。如果页面推荐新的 Workers Builds，可以通过底部 Continue to Pages 进入 Pages |

---

## 附：不想用 GitHub 的命令行路线

如果你之后觉得 GitHub Desktop 麻烦，也可以在项目目录直接部署（第一次仍要建 KV 并把 ID 填进 `wrangler.toml`）：

```powershell
cd "<你的项目文件夹>"
npx wrangler login
npm run build:css
npx wrangler pages project create dota1-bp-arena --production-branch main
npx wrangler pages secret put SESSION_SECRET --project-name dota1-bp-arena
npx wrangler pages secret put LLM_API_KEY --project-name dota1-bp-arena
npm run deploy
```

`wrangler login` 会打开浏览器让你点授权；`secret put` 会让你输入/粘贴密钥；这些命令会交互式提问，照提示回车即可。两条路线二选一即可，不建议同时混用（同一个 Pages 项目连了 Git 又反复手工上传会增加混淆）。

---

**遇到卡住的地方：** 把 Cloudflare / GitHub Desktop 那一步的英文提示或截图发出来，对照上面“常见问题”表定位即可。绝大多数首次失败都来自三个地方：KV ID 没替换、仓库根目录多套了一层文件夹、Secret 加完没有 Retry deployment。
