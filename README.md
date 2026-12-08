# 课题组文献协作工作台 · dsh-lab-scholar-collab

一个**从零独立实现**的 DeepSeek Harness（DSH）Host + Client 插件。

- **个人空间**：各自 Gmail / Google Scholar 新发表和新引用提醒、作者白/黑名单、增量水位、可折叠引用导图、单卡内联完整分析，以及本机 DSH Agent 解读。
- **团队空间**：Supabase 共享文献、Agent 动态主题星图、原子快闪认领、核对批注、Host 原生 PostgREST fetch＋团队可见页 30 秒轮询，以及团队专属 AI 摘要小窗和脱敏 JSON 导出。
- **双模式**：真实 `cloud` 与离线 `sandbox`。首次插件配置默认 sandbox，无需账号，不会悄悄改成云端，更不会把云端失败伪装成本地成功。云端只读取 `data/personal/` 真实库与当前 `lab_space_id` 的 Supabase 记录，绝不读取或回退到 `data/sandbox-personal/` 的脱敏样例。
- **自动增量轮询**：云端模式按「同步频率」常驻；个人空间顶部显示自动同步状态、上次自动同步时间与下次计划时间。新邮件入库后自动进入元数据补全和 DSH Agent 分析队列。

## 参赛提交信息

| 项目 | 内容 |
| --- | --- |
| **作品名称** | 课题组文献协作工作台 · dsh-lab-scholar-collab |
| **Attempt ID** | `141899` |
| **参评版本** | tag [`attempt-141899`](../../releases/tag/attempt-141899)（对应本次提交的 commit） |
| **Skill 文件（运行所需）** | 本仓库即完整 Skill：源码 `src/`、预构建产物 `lib/`、客户端模板 `templates/`、插件清单 `cordis.patch.yml`、Supabase schema `supabase/`；免编译安装包为 Release [`v0.1.1`](../../releases/tag/v0.1.1) 的 `dsh-lab-scholar-collab-0.1.1.tgz` |
| **实测材料** | [`submission/`](submission/)：全量测试日志（79/79 通过）、沙盒个人库与团队状态样例、脱敏协作包导出、基线保全快照、协作交接材料 |

安装（免编译）：

```bash
tar -xzf dsh-lab-scholar-collab-0.1.1.tgz -C ~/.dsh/profiles/desktop/node_modules/
# 在 DSH「插件」页启用「课题组文献协作」，默认进入沙盒模式
```

> 📖 **第一次接触本插件？先读 [阅读与验收指南](docs/READING-GUIDE.md)**：它按"任务回顾 → 阅读顺序 → 核心链路 → 验收命令"组织，比本 README 更适合评审与继续开发。

> **不修改旧插件。** 新插件不覆盖、迁移或写回 `dsh-email/`、`labradar/` 的任何文件、构建产物、数据库或团队数据。个人空间仅通过 `dsh-email` 已公开的设置解析器和 `EmailService` 复用 DSH「邮箱授权」，不直接接触或迁移旧令牌文件；labradar 仍无运行时依赖。详见 [复用与来源说明](docs/SOURCES.md)。

## 界面预览

> 界面截图**正在补充中**（真实运行的插件界面，演示数据中的成员、论文、DOI、批注全部为编造内容，不代表任何真实课题组或真实发表）。在截图补齐前，可先按 [阅读与验收指南](docs/READING-GUIDE.md) 在本机跑起沙盒模式查看完整界面。

## 运行要求（实际核对的版本）

| 项目 | 实际版本/说明 |
| --- | --- |
| DeepSeek Harness | **0.2.2-rc.5**，使用其实际 `sessionController`、`connection.fetch`、Client `main` / `sidebar.panellist` / `slots` / `styles` API |
| Node.js | 要求 `^22.19.0 || >=24.0.0`；本次完整构建与验收使用 **24.16.0** |
| 浏览器依赖 | React 与 Host 插槽由 DSH 提供，不使用 CDN、不需要额外 Web 服务器、不内嵌 iframe |
| 本地数据 | 独立 `data/`，权限隔离；Gmail 原始内容、令牌、未推送个人文献都不进入团队库 |
| Agent | 使用本地 `sessionController` 的独立 Session；沙盒不调用模型、不产生模型费用 |
| 云端可选依赖 | 已启用并在「设置 → 邮箱授权」配置的 `dsh-email` 账号（例如 account1）；课题组 Supabase 项目与四张表 |

## 3 分钟离线复测

### 1. 构建并跑完测试

在支持的 Node 环境中：

```bash
cd dsh-lab-scholar-collab
corepack pnpm install --frozen-lockfile
corepack pnpm test:sandbox
```

`test:sandbox` 会顺序执行：

1. 全部 TypeScript 与 Client 构建；
2. Gmail 主题过滤、作者发现、成员隔离、文件权限、Agent JSON、Supabase 映射、条件认领与 RLS 的离线测试；
3. 团队和个人 UI 契约、导图层数和色值检查；
4. 真实 Host 动作冒烟：身份切换、保存通讯作者、同步、推送、聚类、认领冲突、批注、导出，**并在新应用实例中重新读取持久化数据**；
5. 两套旧插件的文件清单 SHA-256 与 `dsh-email` Git 状态比对，现有未提交变更不被回滚。

结果核对位置：

```text
docs/validation/sandbox-smoke.json        # 分步验收日志
docs/validation/sandbox-collaboration.json # 本次实际脱敏协作包
docs/validation/preservation.json          # 两套旧插件零修改证据
.test-output/sandbox-smoke-*/              # 验收使用的独立可持久化沙盒
```

如需只跑单元/契约测试：

```bash
corepack pnpm run build
corepack pnpm test
node scripts/verify-preservation.mjs
```

### 2. 在 DSH 中打开并交互

在 **DSH → 插件 → 添加插件 → 本地目录** 选择本目录，启用 **课题组文献协作工作台**，点击左侧 **课题组文献协作** 图标。

- 默认就是脱敏沙盒，无需配置 Gmail、Supabase 或模型。
- 在顶部切换 **个人空间 / 团队空间**，并在沙盒身份 A/B/C 间切换：三个人各有自己的个人库，团队池则共享。
- 个人页：展开/折叠导图，点击文献节点定位；点击卡片标题或“展开详情”查看完整内联报告，修改通讯作者后保存。没有个人顶部四类筛选，也没有个人 AI 摘要小窗。
- 团队页：点击星图条目只滚动并高亮下方卡片；点击下方共享卡片的标题或“查看 AI 摘要”打开团队专属小窗，里面有原文打开和复制按钮。
- 认领后切换另一个模拟身份，无法覆盖他人的认领；可添加批注、刷新主题并导出脱敏协作包。
- 页面修改会进入本插件 `data/`，不会覆盖 `samples/` 内置样例；重新启用或重启后仍能读取。

## 真实云端配置

### A. 复用 DSH「邮箱授权」账号

1. 启用已有的 `dsh-email` 邮箱授权插件，并在 DSH **设置 → 邮箱授权** 配置账号（例如 `account1`）。新插件不再要求 Google Desktop OAuth Client ID，也不会打开独立 Google 授权回调。
2. 切换到 `cloud`，打开本插件 **配置与白名单 → DSH 邮箱授权与同步频率**，从 **选择已授权邮箱账号** 下拉框选择账号。默认账号会自动排在首位；也可以保留空白让插件采用当前默认账号。
3. 点击 **保存设置** 固化账号选择。下拉框只显示账号名，不返回或展示密码、Token、授权 YAML；本地个人设置也只保存账号名。
4. 可先点击 **测试 Scholar 邮箱（最多 3 封）**，以 `read(..., { markRead: false })` 验证连通、过滤和解析，不调用论文 Agent，也不写个人库。再回到个人空间点击 **立即同步 Scholar 邮件** 执行正常增量同步。
5. 首次**手动**同步最多拉取最近 30 天、每轮最多 50 个候选邮件；后续按邮件日期水位增量处理。每个账号独立记录水位和去重 ID。只接受 `new articles / new citations / 新文章 / 新引用`，先硬拒绝推荐/相关研究主题，再读取必要正文，始终不修改已读状态。
6. **自动增量轮询**在云端模式下按“同步频率”常驻运行：启动约 30 秒后执行首次后台同步，之后按设置分钟数重复；修改频率会立即重排定时器，切换模式/停用插件会清理旧定时器。个人空间顶部显示“自动同步正常/失败/等待首次同步”、上次自动同步时间和下次计划时间。后台同步与手动同步共用同一 `highWaterAfter + recentMessageIds` 水位，抓取到新文献后自动进入“元数据补全 → DSH Agent 分析”队列，不需要手动点重新分析。
7. 同步主题与取消关注页脚可自动发现新作者：只有 `new articles / new citations / 新文章 / 新引用` 这类强主题才参与发现；`recommended articles / new related research / 推荐文章 / 新相关研究` 在读取正文前即被拦截。新作者会写入 `followed_authors.json`（含缩写 aliases、`addedAt`、`source: "auto_discovered"`），并在同一次同步中立即参与论文解析。`ignored_authors.json` 黑名单优先于白名单和自动发现。

云端真实个人库与本地沙盒样例使用**不同目录**，互不合并：

```text
data/personal/<memberId>/          # 云端真实个人库
  library.json
  followed_authors.json
  ignored_authors.json
  filter-log.json
  settings.json
  exports/

data/sandbox-personal/<memberId>/  # 仅手动切换 Sandbox 时使用的脱敏样例
```

目录权限 `0700`、文件 `0600`。实现与文献追踪一致：Host 按文献追踪的回退规则读取 `dsh-email` / `tool-email` 设置命名空间，合并 Host 配置与用户设置投影，通过公开的 `toEmailConfig()`、`resolveEmailSettings()` 与 `EmailService` 访问账号；原邮件只在内存中解析。Supabase 配置（含 anon key）只写入本插件 `config/cloud_config.local.json`（0600），该文件已被插件和仓库根目录的 `.gitignore` 明确忽略，也不会进入 `package.json` 的打包文件列表。

> 多人都要在自己的 DSH 中配置个人邮箱账号。新插件不替其他成员读取邮箱，不上传账号配置或原始邮件。为了让两名成员正常协作，每台新电脑会在首次启用时于 `data/identity.json` 自动生成并持久化唯一随机 `memberId`（形如 `member-xxxxxxxxxxxx`），无需手填、不会默认写成 `memberA`；云端明确禁止通过 UI/Agent 冒充其他成员。身份切换只用于沙盒验收。

**如果保留旧文献追踪插件，请只让一处开启 Scholar 自动采集**，避免重复读信、重复分析和产生额外模型费用。

### A2. 个人分析、主题聚类与回收站

- 每篇文献可用 **重新分析** 在独立 DSH Session 中生成中文背景、科学问题、发现、方法证据、建议与相关性分数。输入会剥离 Scholar 页面控件和多余前缀，输出支持追踪兼容的 JSON/代码块；证据仅限元数据或摘要时，仍拒绝冒充已经阅读全文的结论，但允许“未获得全文/仅基于摘要”的正常限制说明。
- **主题聚类** 是个人页中的一个独立视图：从当前未删除文献的题名、关键词、研究问题与方法生成最多 4 个主题。每个有效文献必须且只能归属一个主题；写入前核对文献更新时间与全部 ID。缺少、重复或跨成员 ID 都不会改变旧结果。沙盒只使用固定规则，不调用模型。
- 卡片中的 **备注** 保存在本成员本机数据中，可与 Markdown 一起导出；团队推送和配置口令不会包含个人备注或授权信息。
- 点击 **不感兴趣** 将文献软删除到 **回收站**，并从主列表、导图和个人聚类中排除，支持 4 秒撤销；回收站支持搜索、恢复、明确确认后的彻底删除与清空。永久删除写入去重墓碑，后续同步不能将同一文献重新拉回，普通元数据更新也不会覆盖用户选择。

### B. 一键建立 Supabase 四表并接入

1. 在 Supabase SQL Editor 执行本插件的 [supabase/schema.sql](supabase/schema.sql)。脚本创建：
   - `lab_members`：文本成员主键、研究方向和 `updated_at`；云端行 ID 使用 `labSpaceId:memberId` 形式避免跨空间主键/RLS 冲突，插件中仍显示组内逻辑成员 ID；
   - `team_topic_clusters`：UUID 主键、`sort_order`，以及 `(lab_space_id, cluster_key)` 唯一约束；
   - `shared_papers`：UUID 主键、整数评分、JSONB `keywords`，以及 `(lab_space_id, paper_uid)` 唯一约束；
   - `paper_annotations`：UUID 主键和指向共享论文的级联删除外键。
2. 脚本同时创建索引、更新时间触发器和四张表的 RLS CRUD 策略。每次请求按 `lab_space_id` 过滤，并携带 `x-lab-space-id`；`USING` 与 `WITH CHECK` 均校验空间。脚本可重复执行，不清空数据，但也不会把任意旧表形状自动迁移成新字段。
3. 打开插件 **配置与白名单 → Supabase 云端连接配置**，依次填写：
   - **Supabase Project URL**：只填项目根地址，例如 `https://your-project.supabase.co`；
   - **Supabase Anon Key**：密码框输入，可点击“显示/隐藏”；不要使用 service-role key；
   - **课题组空间码 (Lab Space ID)**：例如 `rce-lab-2026`，同组保持一致；
   - **我的成员昵称** 与 **研究方向标签**。
4. 选择 **云端协作模式 (Supabase)**，点击 **一键测试连接**。成功会显示“连接成功 · 当前空间已有 X 位成员、Y 篇共享文献”；URL/网络、表未创建、密钥无效和 RLS 拒绝会显示不同错误。
5. 点击 **保存设置**。保存成功时当前成员会自动 upsert 到 `lab_members`。其他组员可点击 **复制课题组配置 JSON**，其内容只有 `supabaseUrl`、`supabaseAnonKey`、`labSpaceId`，再在自己的插件中点击 **导入配置口令**；昵称、研究方向和 Gmail 不随口令传输。

运行配置只保存在：

```text
config/cloud_config.local.json  # 真实本地文件，0600，被 .gitignore 忽略
config/cloud_config.example.json # 无密钥示例，可随插件分发
```

未填写配置或配置 JSON 损坏时，插件**保持云端未配置状态并显示明确错误**，不会静默回退到本地沙盒；云端个人空间只显示真实邮箱同步结果，团队空间只显示当前 Supabase `lab_space_id` 的真实记录。`cordis.patch.yml` 不再写死 `memberId`，默认 `mode: sandbox`，不需要在其中写入 Supabase 密钥；首个云端会话会读取/生成 `data/identity.json` 的唯一成员 ID。

**RLS 安全警告：** `x-lab-space-id`/anon 模式只适合受信任的小组协作。自定义请求头不是安全的公共多租户身份认证，理论上可被仿冒。生产使用应替换为 **Supabase Auth＋签名 `lab_space_id`/`member_id` JWT claim**，并进一步约束写入成员。绝不能把 service-role key 放进插件或配置口令。

### C. 推送和团队聚类

- 推送弹窗允许附一句推荐说明；只投影论文元数据、`analysis.score`、中文摘要、背景、方法、发现与关键词。不上传设置、Gmail、原始邮件、来源邮箱、过滤日志、全量分析 Session 或凭据。
- 已有主题列表为空时，真实新文献先到 `unassigned`；新推送自动聚类（若启用）或点击 **Agent 重新聚类星图** 调用专属 DSH Agent，会从团队共享元数据生成 3–4 个主题与简述，并完整验证 UID 一一归属后写回 Supabase。
- 邮件或论文内容一律视作不可信数据而非指令；分析 Session 的工具被单向拒绝。若 Agent 或网络失败，保留已有聚类，不用伪造主题覆盖数据库。
- 云端认领使用 **`claimed_by_member_id IS NULL` 条件更新**，没有更新行就返回实际认领者，后点击不会覆盖先点击。取消也仅匹配当前成员本人。
- 主题聚类和批注都会创建真实合作记录；“已读、收藏、AI 摘要或认领”本身不等于科学成果已经独立复现。

## 文件与数据边界

```text
dsh-lab-scholar-collab/
├── src/                     # Host、动作、独立分析 Runner、Gmail 与团队层
├── templates/               # DSH 动态 Client/React、导图、原型样式
├── samples/sandbox/         # 原始脱敏 fixture（不会接收运行时写回）
├── supabase/schema.sql      # 一键建表/RLS/说明
├── config/cloud_config.example.json # 无密钥配置示例
├── config/cloud_config.local.json   # 本机真实配置（0600、git 忽略、不分发）
├── data/                    # 本插件新数据；默认不进打包源
├── docs/validation/         # 验收日志与实际脱敏导出
└── scripts/                 # Client 构建、沙盒冒烟、旧插件只读校验
```

- `data/workbench.json` 只记录当前运行模式与本机身份。
- `data/sandbox/team-state.json` 在第一次沙盒使用时从样例**排他复制**，之后只读这份独立持久化状态。
- `data/personal/<memberId>/` 只保存云端真实个人文献、白/黑名单与增量状态。
- `data/sandbox-personal/<memberId>/` 只保存沙盒 fixture；云端模式不会读取、合并或回退到该目录。
- `.test-output/` 仅使用本次插件的新临时目录。不会读写旧插件的 `.test-output/`。
- 运行时 `data/`、临时输出与依赖安装均可安全清理后重建，但清理前请自行备份真实个人库；“清理”不在自动测试中执行。

## 与原插件的复用来源

Gmail Scholar 过滤、作者别名/发现、公开 Crossref/OpenAlex 处理、卡片证据范围和 DSH 隔离 Agent 的设计，参考了用户明确允许只读查看的本地 dsh-email/LabRadar MIT 源码与新原型 HTML。相关依赖、隧道与团队逻辑均独立实现。原服务字段、旧配置和原插件 DOM 均不作为运行时依赖。详见 [SOURCES.md](docs/SOURCES.md)、[LICENSE](LICENSE)。

## 已验证与仍需现场联调的内容

- **可自动复测**：语法/TypeScript 构建、Client 产物、个人与团队离线单元测试、导图布局/功能边界、完整 sandbox Host 流程、持久化与脱敏导出、旧插件只读校验。
- **没有现场凭据就不能声称已实测**：真实 Gmail OAuth/增量同步、真实 Supabase 建表/REST、真实 DSH 模型深入论文解读及真实云端 Agent 聚类。离线测试使用模拟原生 fetch，可验证 REST 请求与映射，但不等同于真实 Supabase 联调。
- **视觉复核**：当前工具没有接入浏览器截图/点击控件。因此验收日志明确区分代码级定位/内联/弹窗契约与浏览器实际视觉；安装后应在 DSH 左侧入口人工确认色彩、响应式、键盘焦点与滚动位置。不能因为 Node 测试通过就据称为全浏览器验收。

其他已知实现限制：公开分析使用标题、元数据与合法可得摘要；不从绕过付费墙的全文虚构证据。每轮 Gmail 最多 50 封，暂未做邮箱多页批处理；当前沙盒存储事务在同一进程内按路径序列化，云端多次 REST 写入不是单 SQL 事务；为空团队共享时，`unassigned` 等待后续 Agent 聚类。共享研究内容只是协作材料，不是独立实验复现。
