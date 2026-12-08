# Personal DSH email / Scholar pipeline

`src/personal/` contains a standalone filter/parser, member-scoped storage, metadata/Agent analysis, and a narrow Host adapter around the **same `dsh-email` settings and `EmailService` used by the literature tracker**. There is no independent Google Desktop OAuth flow, loopback server, grant token or Profile credential record owned by this plugin.

## Construction

```ts
new PersonalApplication({
  ctx, // Host settings + sessionController
  dataRoot: '<package-root>/data',
  samplesDir: '<package-root>/samples',
  getMode: () => 'sandbox' | 'cloud',
  getActiveMemberId: () => string,
  // optional PersonalMailbox for a test adapter
})
```

Cloud captures the configured active member and rejects member switches. Sandbox only permits `memberA/B/C` and imports each member's fixture once. Existing user edits win over fixture re-import. Sandbox never enumerates accounts, instantiates an `EmailService` pool or invokes a network/agent call.

## Account discovery and mail reads

`DshEmailAccountClient` calls `ctx.settings.describe()` and locates the exact `dsh-email` descriptor. It reads the original `tool-email` Host layer through `configEditor.configuration()`, then projects the user's `dsh-email` edits with `toEmailConfig()` in the same order as `EmailRuntime.getEffectiveSettings()`. Public `resolveEmailSettings()` resolves that merged configuration; account labels shown in the Client contain only:

```ts
{ name: 'account1', isDefault: true }
```

No address, password, OAuth token, `accountsYaml` or complete account object is sent to the Client. Settings are re-resolved when their descriptor revision changes; an older `EmailService` pool is disposed before replacement.

The main paths mirror the literature tracker:

- `listAccounts()` lists configured account names and puts the configured `defaultAccount` first.
- `list(account, afterSeconds, maximum)` fetches bounded header metadata from the account's configured inbox.
- `content(account, summary)` invokes the same `EmailService.read()` with **`markRead:false`**, and rejects an unexpected `markedRead:true` response or UID/folder mismatch.
- Inert rich-body nodes are projected to bounded safe HTML fragments solely so the existing Scholar filter can retain anchors. Text is never executed or treated as instructions.

## Application surface

- `snapshot(memberId?)` returns account-name options and a legacy-compatible `gmailConnected` boolean (now meaning a configured DSH account exists).
- `sync(memberId?)` performs normal incremental header→filter→body parsing and analysis in cloud; sandbox remains fixture-only.
- `probeMailbox(memberId, account?, limit <= 3)` performs a bounded read-only connection/parser check. It invokes no public metadata Agent or analysis Agent, writes no library/settings state, and compares pre/post `seen` flags.
- `setSettings`, author management, `updatePaper`, `saveCorresponding`, `reanalyze`, `exportMarkdown`, `markShared`, `start`/`stop`, and the existing `action(memberId, body)` mirror retain their previous behavior unless selecting `mailAccount`.

`startGoogleOAuth`, `pollGoogleOAuth`, manual `gmailAddress` and `gmailClientId` are removed from the Client/Host action surface. `testMailboxConnection` is the UI action for the bounded probe; `diagnostics` includes it only in cloud mode, then the outer validation log can be saved without raw mail.

## Persistence and per-account waterlines

Each member continues to own `library.json`, `followed_authors.json`, `ignored_authors.json`, `filter-log.json`, `settings.json` below `data/personal/<memberId>/` in cloud mode (0700 directories and 0600 files). Sandbox fixtures use the separate `data/sandbox-personal/<memberId>/` scope, so cloud mode never reads or merges demo data.

Public settings expose `mailAccount`, polling frequency and Agent preferences. Private bookkeeping contains `mailAccountBound`, numeric high-water and at most 2,000 recent UIDs; `publicSettings` omits those fields. Old Desktop OAuth fields are ignored during reads and disappear on the next write. Switching accounts resets the synchronized-account binding, recent IDs and watermark so mailboxes are never mixed.

The first explicit manual synchronization for an account searches the latest 30 days (up to 50 candidates). An automatic first poll starts near its binding time. Later calls use message date high-water plus bounded ID duplicate suppression.

Scholar bodies are fetched only after sender/subject filtering or strong-author discovery. Full content stays request-local and does not enter Supabase, the shared team pool, raw-mail exports or config sharing. Analysis and export code continues to use allow-listed projections only.

## 分析、个人聚类与回收站

`PersonalPaperAnalyzer` 以独立 DSH Session 运行标题/作者/题录与已清洗公开摘要分析。它接受与文献追踪兼容的纯 JSON 或代码块输出，但仍校验完整 schema 和证据范围。保留合法“未获得全文/仅摘要”的说明，不把这类说明本身误判为阅读全文；声称实际读取/掌握未提供全文仍然拒绝。

`personal-clusters.json` 只包含当前成员的未删除个人文献。每次用户主动刷新时才调用 `createPersonalClusters`，最多四个主题，每篇 ID 只能归属一次。持久化签名同时包含文献 ID 和更新时间，因此重新分析、编辑、删除或同步变化会将旧聚类标记为 stale，而不是静默冒充最新分组。`clusterKey: "personal"` 在现有参数转发工具中专用于个人刷新，不进入 Supabase。

回收站实现与文献追踪相同的核心契约：

- `dismissPaper` 是保留元数据、分析、收藏和备注的软删除；底部四秒可 `restorePaper` 撤销。
- `trashCount`/`trashPapers` 与主库分离；回收站支持搜索、恢复、永久删除和清空。
- `deletePaperPermanently` 与 `emptyTrash` 需要界面及 Host 两次确认，且只能处理已经在回收站中的条目。
- `tombstones.json` 同时记录 DOI/UID 和规范化标题 UID，绝不静默淘汰或重置；`performSync` 在入库/分析前跳过这类已删 UID。
- 用户备注有独立的 `note/noteUpdatedAt`，字符长度最多 10000，只进入本机和 Markdown 的“个人备注”小节，不进入团队显式 `shareNote`、个人聚类输入或 Supabase。

## Known boundaries

- Public enrichment only retrieves Crossref/OpenAlex metadata/abstracts; evidence is not promoted to `fulltext` without actual full-text evidence.
- Normal sync processes at most 50 listed candidates per run. The read-only diagnostic intentionally caps candidates at 3 and does no Agent work.
- Pre/post `seen` comparison proves the relevant candidates' observed flags were unchanged during the probe. `EmailService.read(..., { markRead:false })` prevents any request to set `\Seen`; ordinary email-client behavior may still differ by transport.
- Offline tests exercise the public adapter contract with in-memory settings/services. A live account check must additionally be executed in the configured DSH Host and logged separately.
