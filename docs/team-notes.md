# Team data layer notes

## Boundary and fixtures

`src/team/` 是独立的 `dsh-lab-scholar-collab` 团队数据层。云端只访问 `lab_members`、`team_topic_clusters`、`shared_papers`、`paper_annotations`，不读取或修改旧插件、个人原始邮件、个人库或旧凭据。

首次沙盒读取会排他复制 `samples/sandbox/team.json` 到 `data/sandbox/team-state.json`；之后只读写这份持久化状态。样例包含三位成员、四个主题、六篇共享论文和多条批注。所有样例均为脱敏虚构数据，不是实际组会记录。

## Application API

```ts
const team = new TeamApplication({
  ctx, dataRoot, samplesDir,
  getMode, getConfig, getActiveMemberId, onChanged,
})
```

- `snapshot(memberId?)`：返回成员、主题、共享论文以及全局/论文内联批注。沙盒始终使用独立 `sandbox-lab`；完整工作台在没有 Supabase 配置时自动保持沙盒。直接以 cloud 构造 `TeamApplication` 且缺少配置时会返回 `unconfigured`，不会伪造沙盒成功。
- `share(personal, member, note, clusterKey)`：只投影论文元数据与 Agent 分析允许字段；DOI 优先、无 DOI 用规范化标题 SHA-256 生成 UID。云端使用 PostgREST `resolution=ignore-duplicates` upsert；已存在的 UID 不覆盖原分享者、创建时间或认领状态。首次分享附一条推荐说明批注。
- `claim(memberId, paperId, true|false)`：云端通过 `claimed_by_member_id=is.null` 条件 PATCH 实现 compare-and-swap；更新 0 行会重新读取实际认领者。取消要求 `claimed_by_member_id=eq.{currentMemberId}`，其他成员不能取消。沙盒用同路径锁模拟同样语义。
- `annotate(memberId, paperId, content)`：验证成员、论文和空间后，直接 `INSERT paper_annotations`，保留 UUID、成员和创建时间。
- `refreshClusters('manual'|'shared')`：沙盒只使用固定 fixture；云端调用独立 DSH Agent Session，从当前云端共享元数据生成 3–4 个中文主题簇。每篇 UID 必须且只能出现一次，主题字段和颜色校验全部通过后，才批量 upsert `team_topic_clusters` 并更新各论文 `cluster_key`。
- `testCloudConnection(input)`：以 `Prefer: count=exact` 轻量读取成员/文献计数；明确区分 URL/网络、缺表、无效密钥和 RLS 错误。
- `exportConfiguration()`：用户主动复制时仅返回 URL、anon key、labSpaceId；Tools 不暴露此 action，昵称、方向与 Gmail 不在口令中。
- `exportArtifact()`：从当前云端或沙盒重新读取并建立显示 allowlist，再递归清理 JWT/API key、本地 POSIX/Windows 路径，以及当前项目 URL/密钥的精确出现。不会导出原始邮件、个人设置、分析 Session 或 OAuth。
- `saveConfiguration(input, member?, syncCloudMember?)`：所有 Supabase 字段只写入 `config/cloud_config.local.json`（0600）。cloud 保存时 `upsert lab_members`；sandbox 仅更新本地沙盒成员，不发起 Supabase 请求。

## Native PostgREST client

`SupabaseTeamStore` 使用 Host/Node 原生 `fetch` 访问 `${SUPABASE_URL}/rest/v1/<table>`，不使用浏览器直连、CDN 或 Supabase SDK。每个请求都包含：

```text
apikey: <local anon key>
Authorization: Bearer <local anon key>
x-lab-space-id: <configured lab space>
```

所有查询和条件更新额外带 `lab_space_id=eq.<space>`。四表快照按稳定列+ID 排序分页读取，声明总数被截断时中止，不会把首页误当全量用于聚类/导出。Client 只调用插件 `connection.fetch` Host route，不持有密钥发起跨域 Supabase 请求。团队标签页可见时每 30 秒调用一次快照刷新，切换团队页或浏览器重新可见时也刷新；Host 不保留隐藏轮询或 Realtime socket。失败刷新按“模式+空间”保留最近一次成功页面，但 `exportArtifact()` 会拒绝在无法取得最新云端数据时生成空包或伪装成最新成功导出。

成员表虽然按要求使用全局文本主键，云端行 ID 实际为 `labSpaceId:memberId`，因此同一逻辑成员可加入多个空间且不会更新其他空间的旧行。UI、论文和批注中的逻辑成员 ID 保持为 `memberId`。云端配置切换先完成远端成员 upsert，再写入本地配置；远端失败不会静默切到新空间。首次分享若论文已写入但推荐说明批注失败，同一原分享者重试会补齐该批注，其他成员重复分享不会借此添加批注。

## Schema / RLS

`supabase/schema.sql` 使用 UUID 主键（成员除外）、整数评分、JSONB `keywords`、主题 `sort_order`、论文 UID/主题键组合唯一约束，以及批注级联外键。四张表都开启 RLS；`USING` 与 `WITH CHECK` 要求行内 `lab_space_id` 与 `x-lab-space-id`（优先签名 JWT claim）相匹配。

该 header＋anon 方案只适合受信任小组，请求头可以仿冒。公网不可信多租户必须改用 Supabase Auth 和签名 `lab_space_id`/`member_id` JWT claim，并进一步约束成员写入；不能使用暴露的 service-role key。

## Offline verification

```sh
corepack pnpm test:sandbox
node scripts/verify-preservation.mjs
```

测试覆盖原生 fetch 请求头/过滤条件、连接计数、字段映射、upsert 去重、0 行条件认领、批注和聚类写回、错误分类、空配置默认 sandbox、沙盒完整闭环、导出脱敏和旧插件保护。所有云端 fetch 都是本地模拟，不会产生真实网络请求或模型用量。

旧插件保护同时保留历史差异和当前任务参考点，避免把用户已有改动误判为新插件写入。当前工具没有浏览器截图/点击控制，因此源码契约通过不等于已做浏览器视觉验收。

## Known limitations

- 尚无真实 Supabase 项目及真实 DSH 模型联调结果；这必须在用户执行 SQL 并保存实际配置后现场确认。
- 分享与首条批注、聚类多行 REST 写入都不是单 SQL 事务。Agent JSON 在任何写入前先完整校验；中途网络失败后可刷新/重试。生产可通过安全审查的 `SECURITY INVOKER` RPC 加强事务性。
- 沙盒同路径锁只在当前进程有效；独立 OS 进程写入同一沙盒文件不在支持范围。
- 可重复执行的 DDL 不会自动迁移任意旧版同名表。旧类型不兼容时应先备份，并由管理员显式迁移或使用新项目。
