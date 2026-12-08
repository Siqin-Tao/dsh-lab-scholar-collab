# 课题组文献协作插件 · 阅读与验收指南

> 适用对象：要使用、评审、维护或继续开发 `dsh-lab-scholar-collab` 的同学。
> 本文回答三个问题：**这次做了什么、代码怎么读、怎样验证它真的能跑。**

---

## 0. 一分钟速览

| 项目 | 内容 |
| --- | --- |
| 插件名 | `dsh-lab-scholar-collab`（Host + Client 一体） |
| 个人空间 | 复用 DSH「邮箱授权」抓 Scholar 提醒 → 过滤 → 分析 → 本机库 → 个人主题聚类 |
| 团队空间 | Supabase 四表：共享文献、主题星图、快闪认领、核对批注、脱敏导出 |
| 双模式 | `cloud` 真实云端 / `sandbox` 离线演示（默认 sandbox，不联网、不调模型） |
| 当前自检 | TypeScript 构建通过；**70/70** 单元与契约测试通过；**11/11** 沙盒功能检查通过 |
| 真实验证 | `account1` 只读抓取、单篇真实 Agent 分析、真实个人主题聚类均已完成（见第 8 节） |
| 核心铁律 | 不改旧插件；密钥只落本地 0600 文件；邮件正文不写团队库 |

---

## 1. 任务回顾：这次会话做了什么

### 1.1 阶段一：接入 Supabase 云端协作后端

**目标**：把"推送到团队、星图聚类、快闪认领、批注、脱敏导出"从离线演示变成多人实时云端同步。

| 产物 | 位置 | 说明 |
| --- | --- | --- |
| 建表脚本 | [supabase/schema.sql](supabase/schema.sql) | 四表 + 索引 + 触发器 + RLS，可重复执行 |
| 原生 REST 客户端 | [src/team/supabase-store.ts](src/team/supabase-store.ts#L49) | Host 用原生 `fetch` 调 PostgREST，**不含 SDK、无 CDN** |
| 沙盒实现 | [src/team/sandbox-store.ts](src/team/sandbox-store.ts#L55) | 与云端同一 `TeamStore` 接口 |
| 云端配置 | [`config/cloud_config.local.json`](config/cloud_config.example.json) | 0600 权限、已 gitignore，只存本机（示例文件可分发） |
| 设置面板 | [templates/workbench.js](templates/workbench.js#L29) | 模式切换、URL、Anon Key 显隐、空间码、昵称、连接测试、配置口令 |

关键实现点：

- 论文推送用 `on_conflict=lab_space_id,paper_uid` + `resolution=ignore-duplicates`，重复推送不覆盖原分享者与认领状态。
- 认领用条件更新 `claimed_by_member_id=is.null`；更新 0 行就回读真实认领者，杜绝后点覆盖。
- 云端快照分页读取并校验 `Content-Range` 总数，被截断就报错而非用不完整数据聚类/导出。
- 读取失败保留"最近一次成功视图"，且拒绝生成空的"成功导出"。
- 错误按 URL/网络、缺表、密钥无效、RLS 403 分类提示。

### 1.2 阶段二：改为复用 DSH「邮箱授权」

**目标**：删除独立 Google Desktop OAuth，直接使用 DSH 已配置的账号（如 `account1`）。

| 变化 | 之前 | 现在 |
| --- | --- | --- |
| 账号来源 | 手填 Gmail + Client ID + 独立授权回调 | `设置 → 邮箱授权` 的下拉框 |
| 设置项 | Gmail 地址、OAuth Client ID | 已授权账号 + 同步频率 + 只读测试 |
| 授权实现 | 自带 PKCE/loopback/token 存储 | 复用 `dsh-email` 的公开设置解析与 `EmailService` |
| 读信方式 | Gmail API GET | `EmailService.read(..., { markRead: false })` |

实现文件：[src/personal/gmail.ts](src/personal/gmail.ts#L111)（`DshEmailAccountClient`）。
设置命名空间按文献追踪的回退规则依次匹配 `dsh-email` / `tool-email` / `include:tool-email`，并合并 Host 配置层与用户设置投影，顺序与 `EmailRuntime.getEffectiveSettings()` 一致。

真实验证（[`docs/validation/scholar-account-readonly.json`](docs/validation/scholar-account-readonly.json)）：

- 候选 Scholar 邮件 3 封，按规则读正文 2 封，"相关研究"那封未读正文；
- 解析出 2 篇文献，触发 1 次作者发现；
- 读取前后未读标志一致；未调用 Agent、未写个人库、未写 Supabase。

### 1.3 阶段三：修复分析 + 个人聚类 + 不感兴趣/回收站

**分析为什么"未完成"**：不是抓不到邮件、也不是模型不可用。旧实现有两个问题：

1. 对整份 JSON 做"全文"正则，连"未获得原文全文，仅基于摘要"这类**合规限制说明**也判为造假而整篇拒绝；
2. 摘要中混入 Scholar 页面控件（`保存 / 速读重点 / 取消快讯 / Google 学术搜索发送此邮件…`）和 `[PDF]/[HTML]` 前缀，误导模型并降低公开元数据匹配率。

**修复**（[src/personal/analysis.ts](src/personal/analysis.ts)）：

- `cleanPaperTitle()`（[L14](src/personal/analysis.ts#L14)）去前缀；`sanitizePublicEvidence()` 剥离页面控件；
- `parsePaperAnalysisJson()`（[L42](src/personal/analysis.ts#L42)）兼容纯 JSON / 代码块 / 前后说明中的 JSON，但完整 schema、数组边界、0–100 分数仍强校验；
- `assertEvidenceClaims()`（[L66](src/personal/analysis.ts#L66)）先剔除"未读全文/仅摘要"等否定声明，再检查真正的全文断言；
- 提示词明确 `fullTextProvided` 与"限制说明不是禁止输出"。

**个人主题聚类**（[src/personal/clusters.ts](src/personal/clusters.ts#L115)）：独立 DSH Session，最多 4 个中文主题，每篇论文必须且只能归属一次；跨成员 ID、缺漏、重复、空簇全部拒绝写入。

**不感兴趣 / 回收站**（照搬文献追踪的交互契约）：

| 能力 | 行为 |
| --- | --- |
| 不感兴趣 | 软删除，立即从列表/导图/聚类消失，底部 4 秒可撤销 |
| 回收站 | 搜索、恢复、彻底删除、清空，与主库分离计数 |
| 彻底删除 | 界面确认 + Host 强制 `confirmed: true`；写入去重墓碑，同步不能复活 |
| 备注 | 仅本机个人库，随 Markdown 导出，不进团队、不进聚类输入 |

**本阶段修掉的真实缺陷**（都补了回归测试）：

- 删除/恢复/清空返回了个人层快照 → 前端收不到 `revision`，界面不刷新；
- 固定聚类超过 4 组会静默漏文献 → 改为"前 3 组 + 综合交叉组"，全覆盖；
- 固定聚类可能生成中文/超长 key → 改为稳定 ASCII 短 key；
- 聚类签名只含文献 ID → 加入 `updatedAt`，重析后旧聚类变 `stale`；
- 墓碑超过 5000 条会静默淘汰 → 改为超限报错，绝不悄悄允许复活；
- "待分析"占位文本被显示为"已完成" → 改用 `analysisSessionId` 判定。

---

## 2. 推荐阅读顺序

### 路线 A：只想把它用起来（10 分钟）

读第 8 节"验收与复现"与第 6 节"数据与配置"，跳过源码。

### 路线 B：评审代码（约 40 分钟）

| 顺序 | 文件 | 关注点 |
| --- | --- | --- |
| 1 | [src/application.ts](src/application.ts#L28) | 统一 action 路由器，看懂所有写入口 |
| 2 | [src/team/supabase-store.ts](src/team/supabase-store.ts#L49) | 原生 REST、条件更新、分页完整性 |
| 3 | [supabase/schema.sql](supabase/schema.sql) | 表结构、唯一约束、RLS |
| 4 | [src/personal/gmail.ts](src/personal/gmail.ts#L111) | 账号复用的唯一入口，`markRead:false` |
| 5 | [src/personal/analysis.ts](src/personal/analysis.ts) | 证据边界与输出校验 |
| 6 | [src/personal/storage.ts](src/personal/storage.ts) | 回收站、墓碑、聚类签名 |
| 7 | [test/](test/) 下的 `*.test.mjs` | 每个契约都有对应断言 |

### 路线 C：继续开发（约 2 小时）

在 B 的基础上补：

1. [src/personal/application.ts](src/personal/application.ts#L59) —— 个人业务编排（同步、分析、聚类、删除）；
2. [src/team/application.ts](src/team/application.ts#L220) —— 团队业务编排（分享、认领、批注、导出）；
3. [templates/workbench.js](templates/workbench.js#L185) —— 页面外壳与快照接收；
4. [templates/personal.js](templates/personal.js#L53) 与 [templates/personal-features.js](templates/personal-features.js) —— 个人卡片、标签页、聚类、回收站；
5. [scripts/build-client.mjs](scripts/build-client.mjs) —— Client 打包（esbuild → `lib/client.js`）。

**不要先读**：`lib/`（生成物）、`samples/`（测试样例）、`data/`（运行时数据）。

---

## 3. 目录地图

```text
dsh-lab-scholar-collab/
├── src/
│   ├── index.ts                 # 插件入口：inject、Host route、启动
│   ├── application.ts           # 工作台 action 路由器
│   ├── tools.ts                 # Agent 工具 lab_collab_workspace 映射
│   ├── agent-runner.ts          # 独立 Session 运行 + 工具隔离
│   ├── types.ts                 # 跨层类型（含 PersonalCluster）
│   ├── config.ts                # Host 配置 schema
│   ├── personal/
│   │   ├── gmail.ts             # DSH 邮箱授权适配
│   │   ├── filter.ts            # Scholar 主题硬过滤 / 正文解析
│   │   ├── analysis.ts          # 元数据补全 + Agent 分析 + 证据校验
│   │   ├── clusters.ts          # 个人主题聚类
│   │   ├── storage.ts           # 成员文件、回收站、墓碑、聚类
│   │   ├── application.ts       # 个人业务编排
│   │   └── http.ts              # 有界响应读取
│   └── team/
│       ├── store.ts             # TeamStore 接口 + 映射 + 校验
│       ├── sandbox-store.ts     # 本地 JSON 团队实现
│       ├── supabase-store.ts    # 原生 PostgREST 实现
│       ├── application.ts       # 团队业务编排
│       └── clusters.ts          # 团队星图 Agent
├── templates/                   # 浏览器端（esbuild 打包进 lib/client.js）
│   ├── client.js                # 插槽注册入口
│   ├── workbench.js             # 外壳 + 设置弹窗
│   ├── personal.js              # 个人空间（导图、卡片、内联详情）
│   ├── personal-features.js     # 备注 / 标签页 / 聚类视图 / 回收站
│   ├── team.js                  # 团队空间（星图、卡片、AI 小窗）
│   ├── mindmap.js               # 个人三层导图
│   ├── ui.js                    # 按钮、弹窗、字段等基础组件
│   └── workbench.css            # 原型配色与布局
├── supabase/schema.sql          # 一键建表 + RLS
├── config/
│   ├── cloud_config.example.json # 无密钥示例（可分发）
│   └── cloud_config.local.json   # 真实本机配置（0600，gitignore）
├── data/                        # 运行数据（不进包、不进 git）
├── docs/                        # 说明与验收日志
├── test/                        # 70 项离线测试
├── scripts/                     # 构建、冒烟、旧插件保护
└── samples/sandbox/             # 只读演示样例
```

---

## 4. 四条核心链路

### 4.1 邮件同步（云端模式）

```text
点击「立即同步 Scholar 邮件」
  → action('syncPersonal')                         src/application.ts#L178
  → PersonalApplication.sync / performSync
  → selectedAccount()：已选账号 → 默认账号 → 首个账号
  → DshEmailAccountClient.list(account, afterSeconds, 50)
  → 主题硬过滤（拒绝推荐/相关研究）
  → 只对需要的邮件 content()，内部强制 markRead:false
  → parseScholarMessage → 入库 → 逐篇分析（可失败降级）
  → 写 library.json / filter-log.json / settings.json（0600）
```

要点：账号切换会重置该账号的水位与去重 ID；彻底删除过的文献在入库前被墓碑拦截。

### 4.2 单篇分析（含证据校验）

```text
「重新分析」
  → action('reanalyze')                            src/application.ts#L286
  → PersonalPaperAnalyzer.analyze()                src/personal/analysis.ts#L205
  → 组装 prompt：题录 + 清洗后的公开摘要 + evidenceScope/fullTextProvided
  → DshAgentRunner.run()：独立 Session，工具全部拒绝
  → parsePaperAnalysisJson()：JSON/代码块兼容，schema 强校验
  → assertEvidenceClaims()：先剔除"仅摘要"否定句，再查真全文断言
  → 成功：保存 analysis + analysisSessionId
  → 失败：unanalysed(具体原因)，卡片显示"待分析"，可再次重试
```

### 4.3 个人主题聚类

```text
「刷新主题聚类」
  → action('refreshPersonalClusters')              src/application.ts#L327
  → PersonalApplication.refreshClusters()
  → 仅取当前成员「未删除」文献
  → 云端：createPersonalClusters()（DSH Agent）    src/personal/clusters.ts#L115
    沙盒：fixturePersonalClusters()（固定规则，不调模型）
  → 全量校验：每篇 ID 恰好一次、无跨成员、无空簇、颜色在色板内
  → 写入前比对签名（文献 ID + updatedAt），期间有变化则拒绝覆盖
  → 写 personal-clusters.json；签名不符时读取为 stale=true
```

### 4.4 团队协作五动作

| 动作 | 入口 | 关键语义 |
| --- | --- | --- |
| 推送 | `sharePaper`（[L306](src/application.ts#L306)） | 只投影论文元数据与中文分析；`ignore-duplicates` 去重 |
| 认领 | `claimFlash`（[L318](src/application.ts#L318)） | `IS NULL` 条件更新；0 行即冲突并回读 |
| 批注 | `addAnnotation`（[L323](src/application.ts#L323)） | 直接 INSERT，校验论文属于当前空间 |
| 星图聚类 | `refreshTeamClusters`（[L331](src/application.ts#L331)） | Agent 产 3–4 主题，UID 全覆盖校验后写回 |
| 导出 | `exportTeamArtifact`（[L339](src/application.ts#L339)） | 云端失败拒绝导出；递归脱敏路径与密钥 |

---

## 5. 关键设计决策（为什么这么写）

**Q：为什么浏览器不直连 Supabase？**
浏览器直连要处理 CORS 与 CSP，还会把 anon key 暴露在页面网络面板。现在 Client 只调本插件 Host route，Supabase 请求全部由 Host 原生 `fetch` 发出，且不引入 SDK。

**Q：为什么不用独立 OAuth？**
DSH 已经有「邮箱授权」，再维护一套 OAuth 会产生重复授权、令牌存储与用户困惑。复用后设置区只剩"选账号"，密码/Token 永不进入前端。

**Q：为什么分析要卡"全文"？**
插件只拿到题录与摘要。允许模型声称"读过全文"会让结论失去证据基础。规则是：**限制说明可以写，虚构全文结论不行**。

**Q：为什么删除要软删除 + 墓碑两层？**
软删除让用户可撤销、让同步不回填；墓碑让"彻底删除"真正生效，避免下一封邮件把论文重新拉回来。

**Q：为什么聚类签名要含 `updatedAt`？**
只比 ID 的话，重新分析改了标题/关键词后，旧聚类仍会被当成最新。加入更新时间后，任何内容变化都会让聚类标记 `stale`。

**Q：为什么删除类 action 必须返回完整 `WorkbenchSnapshot`？**
前端只在结果同时含 `personal` 与 `team` 且带 `revision` 时才接受快照。返回个人层对象会导致"后台成功、界面不动"，这是本次修复的真实缺陷之一。

---

## 6. 数据与配置速查

### 6.1 配置

```text
config/cloud_config.local.json   真实配置（0600、gitignore、不进 npm 包）
config/cloud_config.example.json 无密钥示例
```

字段：`labSpaceId`、`supabaseUrl`、`supabaseAnonKey`、`member{displayName, researchFocus, ...}`。

### 6.2 个人数据（云端与沙盒分离，每人独立目录，0700/0600）

```text
data/personal/<memberId>/           # 云端真实库
data/sandbox-personal/<memberId>/   # 沙盒 fixture，仅 Sandbox 模式读取
  library.json          论文库（含 note / dismissed / dismissedAt）
  settings.json         账号选择、同步水位、模型偏好、上次自动同步（不含任何 Token）
  followed_authors.json 关注作者
  ignored_authors.json  黑名单
  filter-log.json       过滤日志
  tombstones.json       永久删除墓碑（UID + 标题 UID）
  personal-clusters.json 个人主题聚类（含签名与分析方式）
  exports/              Markdown 导出
```

云端模式不会读取或回退到 `data/sandbox-personal/`；启动时会清理旧版本误存在 `data/personal/` 里的 fixture 论文、fixture 作者和 demo 过滤日志。

### 6.3 团队数据

- 沙盒：`data/sandbox/team-state.json`（首次从 `samples/` 排他复制）。
- 云端：Supabase `lab_members`、`team_topic_clusters`、`shared_papers`、`paper_annotations`。
- 成员行 ID 使用 `labSpaceId:memberId`，避免同一成员跨空间主键冲突。

### 6.4 表结构一句话版

- `lab_members`：文本主键、显示名、头像、方向、`updated_at`。
- `team_topic_clusters`：UUID 主键、`(lab_space_id, cluster_key)` 唯一、`sort_order`。
- `shared_papers`：UUID 主键、`(lab_space_id, paper_uid)` 唯一、整数 `score`、JSONB `keywords`。
- `paper_annotations`：UUID 主键、指向论文的级联 FK + 同空间复合 FK。

---

## 7. 安全边界（改动前必读）

1. **不改旧插件**：`dsh-email/`、`labradar/` 只读；不以复制、覆盖、迁移方式改动。
2. **密钥不落代码**：真实 Supabase 配置只在 `config/cloud_config.local.json`，0600 且 gitignore；严禁 service-role key。
3. **邮件只读**：正文读取固定 `markRead:false`，并校验服务端没有意外标已读。
4. **不信任内容**：邮件/论文文本是数据不是指令；分析 Session 的工具被 guard 全部拒绝。
5. **导出脱敏**：团队导出只走白名单字段，递归清理 JWT、API key、本地路径。
6. **不冒充成员**：所有写操作使用本机绑定成员；云端切换身份仅在 sandbox 演示。

RLS 提醒：`x-lab-space-id` + anon key 只适合受信任小组；公网多租户应换成 Supabase Auth 的签名 JWT claim。

---

## 8. 验收与复现

### 8.1 命令

```bash
cd "dsh-lab-scholar-collab"
corepack pnpm install --frozen-lockfile
corepack pnpm test:sandbox      # 构建 + 全部测试 + 沙盒冒烟 + 旧插件保护
corepack pnpm test              # 只跑单元/契约测试
node scripts/verify-preservation.mjs  # 只跑旧插件保护
```

### 8.2 结果文件

```text
docs/validation/sandbox-smoke.json                # 分步冒烟日志
docs/validation/sandbox-collaboration.json        # 实际脱敏协作包
docs/validation/preservation.json                 # 旧插件保护
docs/validation/scholar-account-readonly.json     # account1 只读验证
docs/validation/personal-analysis-cluster.json    # 真实分析 + 真实聚类
```

### 8.3 真实验证记录

| 验证 | 结果 |
| --- | --- |
| `account1` 只读探针 | 3 封候选 / 2 封读正文 / 2 篇解析 / 未读状态不变 / 无 Agent、无写库 |
| 单篇真实分析 | 《Irreversibility in Protein Folding…》拿到完整中文分析，score 56，session `lab-collab-agent-personal-f086a135…`，证据范围 `abstract` |
| 真实个人聚类 | `analysisMethod: "DSH Agent"`，4 个主题覆盖 9 篇当前可见文献，未写 Supabase |

### 8.4 当前门禁状态说明

- 单元与契约测试：**70/70 通过**。
- 沙盒功能检查：**11/11 通过**（初始沙盒、身份隔离、内联详情、推送去重、星图、认领冲突、批注、导出、持久化重载等）。
- 旧插件保护：**当前报告 `passed: false`，属预期告警**。原因是并行工作流在 2026-12-03 21:49–21:54 重建了 `dsh-email` 的 `lib/` 与文档，保护脚本的基线检测到内容变化；`labradar/` 目录已不存在。脚本的设计就是"检测到变化必须人工核对，绝不自动回滚或重建"。**本插件没有写入这两个目录。**

---

## 9. 已知边界与未验证项

- 真实 Supabase 项目已由用户在 SQL Editor 建表并测试连接成功；但自动化测试中的云端交互是**本地模拟 fetch**，不等于持续联调。
- 浏览器视觉未做像素级验收：配色、暗色主题、键盘焦点、4 秒撤销动画需人工在 DSH 页面确认。
- REST 多步写入（聚类先写主题再逐篇更新）不是单一 SQL 事务；中途失败需刷新重试。
- 同步每轮最多 50 封候选；首次手动回溯 30 天。
- 分析只基于题录与合法公开摘要，不绕过付费墙。
- 沙盒同路径锁只在当前进程有效。
- `CREATE TABLE IF NOT EXISTS` 不会迁移任意旧表形状。

---

## 10. 继续开发从哪里下手

| 想改什么 | 先看 |
| --- | --- |
| 新增团队动作 | [src/application.ts](src/application.ts) 路由 → [src/team/application.ts](src/team/application.ts) → `TeamStore` 两个实现 |
| 改分析提示或校验 | [src/personal/analysis.ts](src/personal/analysis.ts) + [test/personal-analysis.test.mjs](test/personal-analysis.test.mjs) |
| 改个人聚类 | [src/personal/clusters.ts](src/personal/clusters.ts) + [test/personal-evidence-clusters.test.mjs](test/personal-evidence-clusters.test.mjs) |
| 改回收站行为 | [src/personal/storage.ts](src/personal/storage.ts) + [src/personal/application.ts](src/personal/application.ts) + [templates/personal-features.js](templates/personal-features.js) |
| 改设置面板 | [templates/workbench.js](templates/workbench.js#L29) |
| 改数据库 | [supabase/schema.sql](supabase/schema.sql)，并同步 [test/team-contract.test.mjs](test/team-contract.test.mjs) |

改完务必跑 `corepack pnpm test:sandbox`，并确认 `preservation` 的告警不是自己造成的。
